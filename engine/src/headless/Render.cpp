// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
#include "headless/Render.h"

#include "core/LayerStack.h"
#include "core/PaintLayer.h"
#include "core/PartArray.h"
#include "core/PartBoolean.h"
#include "core/Texture.h"
#include "core/TextureAtlas.h"
#include "core/TextureChannels.h"
#include "core/ThreadPool.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <memory>

namespace sf {

namespace {
constexpr int kSamples = 2; // a side: four a pixel
constexpr int kBand = 32;   // rows one thread draws at a time
constexpr uint32_t kNothing = ~0u;
constexpr glm::vec3 kClay(0.42f, 0.38f, 0.34f);

// One mesh in one place.
struct Instance {
    const Mesh* mesh;
    glm::mat4 place;
    glm::mat3 turn; // for normals
    bool flat = false, painted = false, textured = false, material = false, mirrored = false;
    PartGlass glass;
    uint32_t firstCorner = 0, firstTriangle = 0; // in the lists of everything
};

struct Corner {
    float x, y, z, w; // on the picture (samples), depth 0..1, and clip w
};
struct Hit {
    uint32_t triangle = kNothing;
    float depth = std::numeric_limits<float>::max();
};

uint8_t byteOf(float v) { return uint8_t(std::lround(std::clamp(v, 0.0f, 1.0f) * 255.0f)); }
float toSrgb(float v) { return v <= 0.0031308f ? v * 12.92f : 1.055f * std::pow(std::max(v, 0.0f), 1.0f / 2.4f) - 0.055f; }

// A colour of its own for each face group.
glm::vec3 groupTint(uint32_t g) {
    const float h = std::fmod(float(g) * 0.61803398875f, 1.0f) * 6.0f;
    const auto wave = [&](float at) { return std::clamp(std::abs(std::fmod(h + at, 6.0f) - 3.0f) - 1.0f, 0.0f, 1.0f); };
    return glm::mix(glm::vec3(1.0f), glm::vec3(wave(0.0f), wave(4.0f), wave(2.0f)), 0.45f);
}

struct Lights {
    glm::vec3 key, fill, rim, up;
};

float highlight(const glm::vec3& n, const glm::vec3& l, const glm::vec3& v, float roughness) {
    const float a = std::max(roughness * roughness, 0.03f), a2 = a * a;
    const glm::vec3 h = glm::normalize(l + v);
    const float nh = std::max(glm::dot(n, h), 0.0f), d = nh * nh * (a2 - 1.0f) + 1.0f;
    return a2 / (3.14159f * d * d) * std::max(glm::dot(n, l), 0.0f) * 0.25f / std::max(glm::dot(l, h) * glm::dot(l, h), 0.1f);
}

// A room to be reflected: bright above and in front, a dark floor.
glm::vec3 room(const glm::vec3& d, const Lights& lights, float roughness) {
    const float s = glm::mix(0.12f, 0.8f, roughness), t = std::clamp(d.y / s * 0.5f + 0.5f, 0.0f, 1.0f);
    const float window = std::pow(std::max(glm::dot(d, lights.key), 0.0f), glm::mix(24.0f, 2.0f, roughness));
    return glm::mix(glm::vec3(0.16f, 0.15f, 0.14f), glm::vec3(0.72f, 0.75f, 0.8f), t * t * (3.0f - 2.0f * t)) + glm::vec3(1.0f, 0.97f, 0.92f) * window * glm::mix(1.6f, 0.35f, roughness);
}
} // namespace

AABB shownBounds(const Document& doc) {
    std::vector<int> cutters;
    const std::vector<int> taking = booleanPartIndices(doc);
    if (taking.size() > 1)
        for (size_t k = 1; k < taking.size(); ++k)
            if (doc.parts[size_t(taking[k])].boolean == PartBoolean::Subtract) cutters.push_back(taking[k]);
    AABB box = doc.visibleBounds(cutters);
    if (!box.valid()) box = doc.mesh.bounds();
    return box;
}

void renderScene(Document& doc, const Camera& camera, int width, int height, const RenderLook& look, Image& out) {
    out.width = width, out.height = height;
    out.rgba.assign(size_t(width) * size_t(height) * 4, 0);

    // What there is to draw. The Parts of the scene's Boolean show what comes out of it.
    std::vector<Instance> things;
    Mesh combined;
    std::vector<int> replaced = booleanPartIndices(doc);
    if (std::string error; replaced.size() > 1 && combineOperands(booleanOperands(doc), BooleanSceneOptions{}, combined, error) && combined.triangleCount() > 0) {
        if (combined.normals.size() != combined.positions.size()) combined.recomputeAllNormals();
        things.push_back({&combined, glm::mat4(1.0f), glm::mat3(1.0f)});
        things.back().painted = !look.clay && hasVertexPaint(combined);
    } else {
        replaced.clear();
    }
    for (int i = 0; i < doc.partCount(); ++i) {
        const Part& part = doc.parts[size_t(i)];
        if (!part.visible || std::find(replaced.begin(), replaced.end(), i) != replaced.end()) continue;
        Mesh& m = doc.partMesh(i);
        if (m.triangleCount() == 0) continue;
        if (m.normals.size() != m.positions.size()) m.recomputeAllNormals();
        if (hasTexture(m) && m.texture->fillRevision != m.texture->revision) updateFillLayers(m, mutableTexture(m));
        Instance one{&m, part.transform, glm::transpose(glm::inverse(glm::mat3(part.transform)))};
        one.flat = look.flat || part.shading == Shading::Flat;
        one.textured = !look.clay && hasTexture(m);
        one.painted = !look.clay && hasVertexPaint(m) && !(one.textured && m.texture->ignoreVertexColor);
        one.material = one.textured && hasMaterialChannels(*m.texture);
        one.mirrored = part.reflected();
        one.glass = look.clay ? PartGlass() : part.glass;
        std::vector<glm::mat4> places = partArrayCopies(doc, i);
        places.insert(places.begin(), part.transform);
        for (const glm::mat4& place : places) {
            one.place = place, one.turn = glm::transpose(glm::inverse(glm::mat3(place)));
            things.push_back(one);
        }
    }

    const int w = width * kSamples, h = height * kSamples;
    const glm::mat4 toClip = camera.projection() * camera.view();
    size_t corners = 0, triangles = 0;
    for (Instance& t : things) {
        t.firstCorner = uint32_t(corners), t.firstTriangle = uint32_t(triangles);
        corners += t.mesh->vertexCount(), triangles += t.mesh->triangleCount();
    }
    std::vector<Corner> at(corners);
    for (const Instance& t : things) {
        const glm::mat4 full = toClip * t.place;
        poolFor(t.mesh->vertexCount(), [&](size_t b, size_t e) {
            for (size_t v = b; v < e; ++v) {
                const glm::vec4 c = full * glm::vec4(t.mesh->positions[v], 1.0f);
                const float iw = c.w > 1e-9f ? 1.0f / c.w : 0.0f;
                at[t.firstCorner + v] = {(c.x * iw * 0.5f + 0.5f) * float(w), (0.5f - c.y * iw * 0.5f) * float(h), c.z * iw * 0.5f + 0.5f, c.w};
            }
        });
    }
    const float nearest = camera.ortho ? -std::numeric_limits<float>::max() : camera.nearPlane();

    // The triangles each band of rows has to look at.
    const int bands = (h + kBand - 1) / kBand;
    std::vector<std::vector<uint32_t>> inBand(static_cast<size_t>(bands)), glassInBand(static_cast<size_t>(bands));
    std::vector<uint32_t> owner(triangles); // (which thing a triangle is of)
    for (size_t k = 0; k < things.size(); ++k) {
        const Instance& t = things[k];
        for (size_t i = 0; i < t.mesh->triangleCount(); ++i) {
            owner[t.firstTriangle + i] = uint32_t(k);
            if (t.mesh->triangleHidden(uint32_t(i))) continue;
            const glm::uvec3& tri = t.mesh->triangles[i];
            const Corner &a = at[t.firstCorner + tri.x], &b = at[t.firstCorner + tri.y], &c = at[t.firstCorner + tri.z];
            // (one that runs past the eye is left out: only a camera inside the model has any)
            if (!camera.ortho && (a.w < nearest || b.w < nearest || c.w < nearest)) continue;
            const float top = std::min({a.y, b.y, c.y}), bottom = std::max({a.y, b.y, c.y});
            const float left = std::min({a.x, b.x, c.x}), right = std::max({a.x, b.x, c.x});
            if (!(bottom >= 0.0f) || !(top < float(h)) || !(right >= 0.0f) || !(left < float(w))) continue;
            const int from = std::clamp(int(top) / kBand, 0, bands - 1), to = std::clamp(int(bottom) / kBand, 0, bands - 1);
            for (int r = from; r <= to; ++r) (t.glass.active() ? glassInBand : inBand)[size_t(r)].push_back(uint32_t(t.firstTriangle + i));
        }
    }

    const bool anyGlass = std::any_of(things.begin(), things.end(), [](const Instance& t) { return t.glass.active(); });
    std::vector<Hit> hits(size_t(w) * size_t(h)), glassHits(anyGlass ? hits.size() : 0);
    const auto draw = [&](const std::vector<std::vector<uint32_t>>& list, std::vector<Hit>& into) {
        ThreadPool::shared().run(size_t(bands), [&](size_t band) {
            const int y0 = int(band) * kBand, y1 = std::min(y0 + kBand, h);
            for (const uint32_t id : list[band]) {
                const Instance& t = things[owner[id]];
                const glm::uvec3& tri = t.mesh->triangles[id - t.firstTriangle];
                const Corner &a = at[t.firstCorner + tri.x], &b = at[t.firstCorner + tri.y], &c = at[t.firstCorner + tri.z];
                const float area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
                if (!(std::abs(area) > 1e-12f)) continue;
                const float inv = 1.0f / area;
                const int left = std::max(0, int(std::floor(std::min({a.x, b.x, c.x}) - 0.5f))), right = std::min(w - 1, int(std::ceil(std::max({a.x, b.x, c.x}))));
                const int top = std::max(y0, int(std::floor(std::min({a.y, b.y, c.y}) - 0.5f))), bottom = std::min(y1 - 1, int(std::ceil(std::max({a.y, b.y, c.y}))));
                for (int y = top; y <= bottom; ++y) {
                    const float py = float(y) + 0.5f;
                    for (int x = left; x <= right; ++x) {
                        const float px = float(x) + 0.5f;
                        const float u = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) * inv;
                        const float v = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) * inv;
                        const float q = 1.0f - u - v;
                        if (u < 0.0f || v < 0.0f || q < 0.0f) continue;
                        const float depth = u * a.z + v * b.z + q * c.z;
                        Hit& hit = into[size_t(y) * size_t(w) + size_t(x)];
                        if (depth < hit.depth) hit = {id, depth};
                    }
                }
            }
        });
    };
    draw(inBand, hits);
    if (anyGlass) draw(glassInBand, glassHits);

    // Light that comes with the camera, so that a side nobody lit does not exist; the hemisphere stays with the world.
    const glm::mat3 toWorld = glm::mat3(glm::mat4_cast(camera.orientation()));
    const Lights lights{glm::normalize(toWorld * glm::vec3(-0.45f, 0.62f, 0.64f)), glm::normalize(toWorld * glm::vec3(0.75f, 0.1f, 0.55f)),
                        glm::normalize(toWorld * glm::vec3(0.35f, 0.55f, -0.75f)), glm::vec3(0, 1, 0)};
    const glm::vec3 eye = camera.position(), forward = camera.forward();

    struct Spot {
        glm::vec3 p, n;
        float u, v, q;
    };
    const auto spotOf = [&](const Hit& hit, int x, int y, const Instance& t, const glm::uvec3& tri) {
        const Corner &a = at[t.firstCorner + tri.x], &b = at[t.firstCorner + tri.y], &c = at[t.firstCorner + tri.z];
        const float px = float(x) + 0.5f, py = float(y) + 0.5f;
        const float inv = 1.0f / ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
        float u = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) * inv, v = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) * inv, q = 1.0f - u - v;
        if (!camera.ortho) { // (straight on the picture is not straight in space)
            u /= a.w, v /= b.w, q /= c.w;
            const float sum = 1.0f / (u + v + q);
            u *= sum, v *= sum, q *= sum;
        }
        Spot s;
        s.u = u, s.v = v, s.q = q;
        const Mesh& m = *t.mesh;
        s.p = glm::vec3(t.place * glm::vec4(m.positions[tri.x] * u + m.positions[tri.y] * v + m.positions[tri.z] * q, 1.0f));
        s.n = t.flat ? glm::cross(m.positions[tri.y] - m.positions[tri.x], m.positions[tri.z] - m.positions[tri.x]) : m.normals[tri.x] * u + m.normals[tri.y] * v + m.normals[tri.z] * q;
        s.n = t.turn * s.n;
        const float long2 = glm::dot(s.n, s.n);
        s.n = long2 > 1e-20f ? s.n / std::sqrt(long2) : -forward;
        return s;
    };

    const auto shade = [&](const Hit& hit, int x, int y) -> glm::vec4 {
        const Instance& t = things[owner[hit.triangle]];
        const uint32_t id = hit.triangle - t.firstTriangle;
        const Mesh& m = *t.mesh;
        const glm::uvec3& tri = m.triangles[id];
        const Spot s = spotOf(hit, x, y, t, tri);
        const glm::vec3 view = camera.ortho ? -forward : glm::normalize(eye - s.p);
        glm::vec3 n = s.n;
        bool inside = false;
        if (glm::dot(n, view) < 0.0f) {
            // (a smooth normal may lean away at the rim of what faces us: only a face that does is seen from behind)
            const glm::vec3 face = t.turn * glm::cross(m.positions[tri.y] - m.positions[tri.x], m.positions[tri.z] - m.positions[tri.x]) * (t.mirrored ? -1.0f : 1.0f);
            inside = glm::dot(face, view) < 0.0f;
            if (inside) n = -n;
            else n = glm::normalize(n - view * glm::dot(n, view) * 1.02f);
        }
        glm::vec3 base = t.painted || t.textured ? glm::vec3(1.0f) : kClay;
        float roughness = 0.62f, metallic = 0.0f, ao = 1.0f;
        glm::vec3 glow(0.0f);
        if (t.painted) base *= m.colors[tri.x] * s.u + m.colors[tri.y] * s.v + m.colors[tri.z] * s.q;
        if (t.textured) {
            const glm::vec2 uv = m.uvs[size_t(id) * 3] * s.u + m.uvs[size_t(id) * 3 + 1] * s.v + m.uvs[size_t(id) * 3 + 2] * s.q;
            const PaintTexture& tex = *m.texture;
            const float fx = (uv.x - std::floor(uv.x)) * float(tex.width) - 0.5f, fy = (uv.y - std::floor(uv.y)) * float(tex.height) - 0.5f;
            const int x0 = int(std::floor(fx)), y0 = int(std::floor(fy));
            const float ax = fx - float(x0), ay = fy - float(y0);
            glm::vec3 sum(0.0f);
            for (int k = 0; k < 4; ++k) {
                const int tx = std::clamp(x0 + (k & 1), 0, tex.width - 1), ty = std::clamp(y0 + (k >> 1), 0, tex.height - 1);
                const uint8_t* p = tex.pixels.data() + (size_t(ty) * size_t(tex.width) + size_t(tx)) * 4;
                sum += glm::vec3(p[0], p[1], p[2]) * (((k & 1) ? ax : 1.0f - ax) * ((k >> 1) ? ay : 1.0f - ay) / 255.0f);
            }
            base *= srgbToLinear(sum);
            if (t.material) {
                BrushMaterial material;
                sampleMaterial(tex, uv, material);
                roughness = material.roughness, metallic = material.metallic, ao = material.ao, glow = material.emissive;
            }
        }
        if (look.marks) {
            if (m.hasFaceGroups()) base *= groupTint(m.facegroupAt(id));
            if (m.hasMask()) base *= 1.0f - 0.6f * std::clamp(m.mask[tri.x] * s.u + m.mask[tri.y] * s.v + m.mask[tri.z] * s.q, 0.0f, 1.0f);
        }
        const float diffuse = 0.34f + 0.12f * n.y + 0.6f * std::max(glm::dot(n, lights.key), 0.0f) + 0.16f * std::max(glm::dot(n, lights.fill), 0.0f) + 0.14f * std::max(glm::dot(n, lights.rim), 0.0f);
        const glm::vec3 mirror = glm::reflect(-view, n), f0 = glm::mix(glm::vec3(0.04f), base, metallic);
        const float edge = std::pow(1.0f - std::max(glm::dot(n, view), 0.0f), 5.0f);
        const glm::vec3 shine = f0 + (glm::max(glm::vec3(1.0f - roughness), f0) - f0) * edge;
        glm::vec3 light = base * (1.0f - metallic) * diffuse * ao;
        light += shine * room(mirror, lights, roughness) * (metallic > 0.0f ? glm::mix(0.35f, 1.0f, metallic) : 0.35f) * ao;
        light += f0 * highlight(n, lights.key, view, roughness) * 1.6f;
        light += glow;
        float cover = 1.0f;
        if (t.glass.active()) {
            const float bounced = glassFresnel(t.glass.ior, std::max(glm::dot(n, view), 0.0f));
            light = t.glass.tint * base * 0.25f + room(mirror, lights, t.glass.roughness) * bounced * 1.4f + glm::vec3(1.0f) * highlight(n, lights.key, view, std::max(t.glass.roughness, 0.12f)) * 0.3f;
            cover = std::clamp(0.16f + bounced + 0.5f * t.glass.roughness + 0.35f * (1.0f - t.glass.transmission), 0.0f, 1.0f);
        }
        if (inside) light *= 0.55f;
        if (look.wire) {
            const Corner* c[3] = {&at[t.firstCorner + tri.x], &at[t.firstCorner + tri.y], &at[t.firstCorner + tri.z]};
            const uint32_t partner = m.quadPartnerAt(id);
            const int diagonal = partner == Mesh::kNoQuad ? -1 : m.quadDiagonal(id, partner);
            for (int k = 0; k < 3; ++k) {
                if (k == diagonal) continue;
                const glm::vec2 p(float(x) + 0.5f, float(y) + 0.5f), a(c[k]->x, c[k]->y), b(c[(k + 1) % 3]->x, c[(k + 1) % 3]->y);
                const glm::vec2 way = b - a;
                const float far = std::abs(way.x * (p.y - a.y) - way.y * (p.x - a.x)) / std::max(glm::length(way), 1e-6f);
                if (far < 0.9f) light = glm::mix(light, glm::vec3(0.02f, 0.05f, 0.12f), 0.8f);
            }
        }
        return glm::vec4(light, cover);
    };

    // How open each place is: what lies just in front of its neighbourhood shades it. Per pixel, over its first sample.
    const glm::mat4 fromClip = glm::inverse(toClip);
    std::vector<glm::vec4> place(size_t(width) * size_t(height), glm::vec4(0.0f)), facing(place.size(), glm::vec4(0.0f));
    poolFor(size_t(height), [&](size_t b, size_t e) {
        for (size_t y = b; y < e; ++y)
            for (int x = 0; x < width; ++x) {
                const Hit& hit = hits[y * kSamples * size_t(w) + size_t(x) * kSamples];
                if (hit.triangle == kNothing) continue;
                const Instance& t = things[owner[hit.triangle]];
                const Spot s = spotOf(hit, x * kSamples, int(y) * kSamples, t, t.mesh->triangles[hit.triangle - t.firstTriangle]);
                const glm::vec3 view = camera.ortho ? -forward : glm::normalize(eye - s.p);
                place[y * size_t(width) + size_t(x)] = glm::vec4(s.p, 1.0f);
                facing[y * size_t(width) + size_t(x)] = glm::vec4(glm::dot(s.n, view) < 0.0f ? -s.n : s.n, 1.0f);
            }
    }, 8, 2);
    const float reach = camera.distance * std::tan(camera.fovY * 0.5f) * 0.12f; // in the scene, and on the picture:
    const float span = 0.12f * float(height) * 0.5f;
    std::vector<float> open(place.size(), 1.0f), soft(place.size(), 1.0f);
    poolFor(size_t(height), [&](size_t b, size_t e) {
        for (size_t y = b; y < e; ++y)
            for (int x = 0; x < width; ++x) {
                const size_t i = y * size_t(width) + size_t(x);
                if (place[i].w == 0.0f) continue;
                const glm::vec3 p(place[i]), n(facing[i]);
                const float start = float((uint32_t(x) * 1973u + uint32_t(y) * 9277u + 26699u) % 64u) / 64.0f * 6.2831853f;
                float shut = 0.0f;
                constexpr int kLooks = 14;
                for (int k = 0; k < kLooks; ++k) {
                    const float far = span * (float(k) + 0.6f) / float(kLooks), turn = start + float(k) * 2.399963f;
                    const int sx = x + int(std::lround(std::cos(turn) * far)), sy = int(y) + int(std::lround(std::sin(turn) * far));
                    if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
                    const glm::vec4& other = place[size_t(sy) * size_t(width) + size_t(sx)];
                    if (other.w == 0.0f) continue;
                    const glm::vec3 to = glm::vec3(other) - p;
                    const float d = glm::length(to);
                    if (d < reach * 0.02f) continue;
                    shut += std::max(glm::dot(n, to / d) - 0.12f, 0.0f) * std::max(1.0f - d / reach, 0.0f);
                }
                open[i] = std::clamp(1.0f - shut * 2.6f / float(kLooks), 0.25f, 1.0f);
            }
    }, 8, 2);
    poolFor(size_t(height), [&](size_t b, size_t e) { // (the grain of so few looks, evened out where the surface goes on)
        for (size_t y = b; y < e; ++y)
            for (int x = 0; x < width; ++x) {
                const size_t i = y * size_t(width) + size_t(x);
                if (place[i].w == 0.0f) continue;
                float sum = 0.0f, n = 0.0f;
                for (int dy = -2; dy <= 2; ++dy)
                    for (int dx = -2; dx <= 2; ++dx) {
                        const int sx = x + dx, sy = int(y) + dy;
                        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
                        const size_t j = size_t(sy) * size_t(width) + size_t(sx);
                        if (place[j].w == 0.0f || glm::dot(glm::vec3(facing[j]), glm::vec3(facing[i])) < 0.8f || glm::length(glm::vec3(place[j]) - glm::vec3(place[i])) > reach * 0.35f) continue;
                        sum += open[j], n += 1.0f;
                    }
                soft[i] = n > 0.0f ? sum / n : open[i];
            }
    }, 8, 2);

    const glm::vec3 back = srgbToLinear(look.background);
    poolFor(size_t(height), [&](size_t b, size_t e) {
        for (size_t y = b; y < e; ++y)
            for (int x = 0; x < width; ++x) {
                glm::vec3 sum(0.0f);
                float covered = 0.0f;
                Hit last;
                glm::vec4 lastLight(0.0f);
                for (int k = 0; k < kSamples * kSamples; ++k) {
                    const int sx = x * kSamples + k % kSamples, sy = int(y) * kSamples + k / kSamples;
                    const size_t i = size_t(sy) * size_t(w) + size_t(sx);
                    glm::vec3 c = back;
                    float there = 0.0f;
                    if (hits[i].triangle != kNothing) {
                        if (hits[i].triangle != last.triangle || look.wire) last = hits[i], lastLight = shade(hits[i], sx, sy); // (the same polygon: the same light)
                        const size_t pixel = y * size_t(width) + size_t(x);
                        c = glm::vec3(lastLight) * (place[pixel].w > 0.0f ? soft[pixel] : 1.0f), there = 1.0f;
                    }
                    if (anyGlass && glassHits[i].triangle != kNothing && glassHits[i].depth < hits[i].depth) {
                        const glm::vec4 g = shade(glassHits[i], sx, sy);
                        c = c * (1.0f - g.w) + glm::vec3(g), there = 1.0f;
                    }
                    sum += glm::min(c, glm::vec3(1.0f)), covered += there;
                }
                constexpr float kShare = 1.0f / float(kSamples * kSamples);
                uint8_t* p = out.rgba.data() + (y * size_t(width) + size_t(x)) * 4;
                for (int c = 0; c < 3; ++c) p[c] = byteOf(toSrgb(sum[c] * kShare));
                p[3] = byteOf(covered * kShare);
            }
    }, 8, 2);
}

} // namespace sf
