// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Colour from a picture. Take a clean picture of the model (op "view"), paint over it with whatever paints pictures, and give the
// painted picture back with the camera it was taken from (op "project"): every point of the surface that camera saw takes its
// colour from the picture. The colour lands in a paint layer of its own, in the Part's texture when it has UVs and on its points
// otherwise, so it can be hidden, blended or erased like any other layer. From SculptForge's web/WebProject.cpp.
#include "headless/Engine.h"

#include "core/BVH.h"
#include "core/LayerStack.h"
#include "core/MemoryGuard.h"
#include "core/PaintLayer.h"
#include "core/Parallel.h"
#include "core/Texture.h"
#include "headless/Render.h"
#include "headless/View.h"

#include <algorithm>
#include <atomic>
#include <cmath>

namespace sf {

namespace {
float smooth(float lo, float hi, float x) {
    const float t = std::clamp((x - lo) / (hi - lo), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

// A picture and where it was seen from.
struct Shot {
    Image picture;
    glm::mat4 toClip{1.0f};
    glm::vec3 eye{0.0f}, forward{0.0f};
    bool ortho = false;
    // What can stand in the way: every shown Part, in its own space.
    struct Blocker {
        const Mesh* mesh;
        const BVH* bvh;
        glm::mat4 toLocal;
    };
    std::vector<Blocker> blockers;
    float lift = 0.0f; // how far off the surface the sight line starts, so a point does not hide itself

    // The picture's colour (sRGB, 0..1) at a clip position's place, bilinear.
    glm::vec3 colour(const glm::vec2& ndc) const {
        const float x = (ndc.x * 0.5f + 0.5f) * float(picture.width) - 0.5f, y = (0.5f - ndc.y * 0.5f) * float(picture.height) - 0.5f;
        const int x0 = int(std::floor(x)), y0 = int(std::floor(y));
        const float fx = x - float(x0), fy = y - float(y0);
        glm::vec3 sum(0.0f);
        for (int k = 0; k < 4; ++k) {
            const int px = std::clamp(x0 + (k & 1), 0, picture.width - 1), py = std::clamp(y0 + (k >> 1), 0, picture.height - 1);
            const uint8_t* p = picture.rgba.data() + (size_t(py) * size_t(picture.width) + size_t(px)) * 4;
            sum += glm::vec3(p[0], p[1], p[2]) * (((k & 1) ? fx : 1.0f - fx) * ((k >> 1) ? fy : 1.0f - fy));
        }
        return sum / 255.0f;
    }
    // How much of the picture a surface point takes (0: none), and its colour.
    float see(const glm::vec3& p, const glm::vec3& n, glm::vec3& rgb) const {
        const glm::vec4 clip = toClip * glm::vec4(p, 1.0f);
        if (clip.w <= 0.0f) return 0.0f;
        const glm::vec2 ndc = glm::vec2(clip) / clip.w;
        const float edge = 1.0f - std::max(std::abs(ndc.x), std::abs(ndc.y));
        if (edge <= 0.0f) return 0.0f;
        const glm::vec3 toEye = ortho ? -forward : glm::normalize(eye - p);
        // Grazing surfaces are smeared in the picture, and its edges rarely sit exactly on the model's: they fade out.
        const float weight = smooth(0.12f, 0.45f, glm::dot(n, toEye)) * smooth(0.0f, 0.03f, edge);
        if (weight <= 0.002f) return 0.0f;
        const glm::vec3 from = p + n * lift + toEye * lift;
        for (const Blocker& b : blockers) {
            const glm::vec3 origin(b.toLocal * glm::vec4(from, 1.0f)), dir = glm::normalize(glm::mat3(b.toLocal) * toEye);
            RayHit hit;
            if (!b.bvh->raycast(*b.mesh, origin, dir, hit)) continue;
            if (ortho || hit.t < glm::length(glm::vec3(b.toLocal * glm::vec4(eye, 1.0f)) - origin)) return 0.0f;
        }
        rgb = colour(ndc);
        return weight;
    }
};

// New paint of `weight` over what a layer has at a spot, or under it (`under`: only what is not covered yet shows it).
void lay(glm::vec3& c, float& a, const glm::vec3& rgb, float weight, bool under) {
    const float top = under ? a : weight, below = under ? weight : a, out = top + below * (1.0f - top);
    if (out <= 0.0f) return;
    c = ((under ? c : rgb) * top + (under ? rgb : c) * (below * (1.0f - top))) / out;
    a = out;
}

// Colours for the points nothing painted: they spread along the surface from the painted ones, nearest first. `weight` 0: none
// yet. True when there was something to spread.
bool spread(const Mesh& m, std::vector<glm::vec3>& colour, std::vector<float>& weight) {
    const size_t nv = m.vertexCount();
    std::vector<uint32_t> start(nv + 1, 0), near;
    for (const auto& t : m.triangles)
        for (int k = 0; k < 3; ++k) start[t[k] + 1] += 2;
    for (size_t v = 0; v < nv; ++v) start[v + 1] += start[v];
    near.resize(start[nv]);
    std::vector<uint32_t> at(start.begin(), start.end() - 1);
    for (const auto& t : m.triangles)
        for (int k = 0; k < 3; ++k) near[at[t[k]]++] = t[(k + 1) % 3], near[at[t[k]]++] = t[(k + 2) % 3];
    std::vector<uint32_t> front, next;
    std::vector<uint8_t> done(nv, 0);
    for (size_t v = 0; v < nv; ++v)
        if (weight[v] > 0.25f) done[v] = 1, front.push_back(uint32_t(v));
    if (front.empty()) return false;
    while (!front.empty()) {
        next.clear();
        for (uint32_t v : front)
            for (uint32_t i = start[v]; i < start[v + 1]; ++i)
                if (!done[near[i]]) done[near[i]] = 2, next.push_back(near[i]);
        for (uint32_t v : next) { // (from finished points only: the order of the ring does not matter)
            glm::vec3 sum(0.0f);
            float n = 0.0f;
            for (uint32_t i = start[v]; i < start[v + 1]; ++i)
                if (done[near[i]] == 1) sum += colour[near[i]], n += 1.0f;
            if (n > 0.0f) colour[v] = sum / n;
        }
        for (uint32_t v : next) done[v] = 1, weight[v] = 1.0f;
        front.swap(next);
    }
    return true;
}

uint8_t byte(float v) { return uint8_t(std::lround(std::clamp(v, 0.0f, 1.0f) * 255.0f)); }

// The layer called `name` (made on top when there is none), in the texture and on the points.
int textureLayerFor(PaintTexture& t, const std::string& name) {
    const int found = t.layers.empty() ? -2 : findTextureLayer(t, name);
    return found >= 0 ? found : addTextureLayer(t, name);
}
int paintLayerFor(Mesh& m, const std::string& name) {
    const int found = m.paintLayers.empty() ? -2 : findPaintLayer(m, name);
    return found >= 0 ? found : addPaintLayer(m, name);
}

// Calls paint(position, normal, vertex weights' triangle and barycentrics, colour, alpha) for every texel of a layer.
template <class Paint>
void eachTexel(const Mesh& m, PaintTexture& t, std::vector<uint8_t>& rgba, const Paint& paint) {
    const int tx = (t.width + kTextureTile - 1) / kTextureTile, ty = (t.height + kTextureTile - 1) / kTextureTile;
    parallelFor(size_t(tx) * size_t(ty), [&](size_t b, size_t e) {
        TexelTile tile;
        for (size_t i = b; i < e; ++i) {
            if (!texelTile(m, t.width, t.height, uint32_t(i), tile)) continue;
            const int x0 = int(i % size_t(tx)) * kTextureTile, y0 = int(i / size_t(tx)) * kTextureTile;
            for (int y = 0; y < kTextureTile && y0 + y < t.height; ++y)
                for (int x = 0; x < kTextureTile && x0 + x < t.width; ++x) {
                    const size_t k = size_t(y) * kTextureTile + size_t(x);
                    if (k >= tile.tri.size() || tile.tri[k] == kNoTexelTriangle || tile.tri[k] >= m.triangles.size()) continue;
                    uint8_t* p = rgba.data() + (size_t(y0 + y) * size_t(t.width) + size_t(x0 + x)) * 4;
                    glm::vec3 c = glm::vec3(p[0], p[1], p[2]) / 255.0f;
                    float a = float(p[3]) / 255.0f;
                    if (!paint(tile.tri[k], tile.bary[k], c, a)) continue;
                    p[0] = byte(c.x), p[1] = byte(c.y), p[2] = byte(c.z), p[3] = byte(a);
                }
        }
    }, 2);
}

// Texels at a larger size (bilinear). `cover`: the last component says how much of the texel is there, and a texel that is
// not there gives none of its colour to its neighbours.
template <class T>
std::vector<uint8_t> grown(const std::vector<uint8_t>& from, glm::ivec2 was, glm::ivec2 now, int parts, bool cover) {
    std::vector<uint8_t> out(size_t(now.x) * size_t(now.y) * size_t(parts) * sizeof(T));
    const T* src = reinterpret_cast<const T*>(from.data());
    T* dst = reinterpret_cast<T*>(out.data());
    parallelFor(size_t(now.y), [&](size_t b, size_t e) {
        for (size_t y = b; y < e; ++y) {
            const float v = std::max((float(y) + 0.5f) * float(was.y) / float(now.y) - 0.5f, 0.0f);
            const int y0 = std::min(int(v), was.y - 1), y1 = std::min(y0 + 1, was.y - 1);
            const float fy = v - float(y0);
            for (int x = 0; x < now.x; ++x) {
                const float u = std::max((float(x) + 0.5f) * float(was.x) / float(now.x) - 0.5f, 0.0f);
                const int x0 = std::min(int(u), was.x - 1), x1 = std::min(x0 + 1, was.x - 1);
                const float fx = u - float(x0);
                const T* q[4] = {src + (size_t(y0) * size_t(was.x) + size_t(x0)) * size_t(parts), src + (size_t(y0) * size_t(was.x) + size_t(x1)) * size_t(parts),
                                 src + (size_t(y1) * size_t(was.x) + size_t(x0)) * size_t(parts), src + (size_t(y1) * size_t(was.x) + size_t(x1)) * size_t(parts)};
                const float w[4] = {(1.0f - fx) * (1.0f - fy), fx * (1.0f - fy), (1.0f - fx) * fy, fx * fy};
                T* d = dst + (y * size_t(now.x) + size_t(x)) * size_t(parts);
                float there = 0.0f;
                if (cover)
                    for (int k = 0; k < 4; ++k) there += w[k] * float(q[k][parts - 1]);
                for (int c = 0; c < parts; ++c) {
                    float sum = 0.0f;
                    const bool weighted = cover && c < parts - 1 && there > 0.0f;
                    for (int k = 0; k < 4; ++k) sum += w[k] * float(q[k][c]) * (weighted ? float(q[k][parts - 1]) : 1.0f);
                    d[c] = T(std::lround(weighted ? sum / there : sum));
                }
            }
        }
    }, 32);
    return out;
}
void grow(std::vector<uint8_t>& rgba, glm::ivec2 was, glm::ivec2 now, bool cover) {
    if (rgba.size() == size_t(was.x) * size_t(was.y) * 4) rgba = grown<uint8_t>(rgba, was, now, 4, cover);
}
void grow(TileImage& image, glm::ivec2 now, bool cover) {
    if (!image.valid()) return;
    TileImage out;
    out.reset(now.x, now.y, image.components(), image.bits(), image.fill());
    if (!image.empty()) {
        const glm::ivec2 was(image.width(), image.height());
        const std::vector<uint8_t> texels = image.dense();
        out.assignDense(image.bits() == 16 ? grown<uint16_t>(texels, was, now, image.components(), cover) : grown<uint8_t>(texels, was, now, image.components(), cover));
    }
    image = std::move(out);
}

// The Part's texture with `size` pixels a side, its layers with it: a finer picture has nowhere to go in a coarser one.
// Left as it is where that can't be: no memory for it, or Fill layers that read maps baked at the size it has.
void growTexture(Mesh& m, int size) {
    const PaintTexture& old = *m.texture;
    if (size <= std::max(old.width, old.height) || fillMapsNeeded(old)) return;
    if (textureColourBytes(size, int(old.layers.size()) + 4) > availableMemoryBytes()) return;
    const glm::ivec2 was(old.width, old.height), now(size, size);
    std::shared_ptr<PaintTexture> t = makeTexture(size, size);
    t->pixels = old.pixels, t->base = old.base;
    grow(t->pixels, was, now, false);
    grow(t->base, was, now, false);
    t->layers = old.layers;
    for (TextureLayer& layer : t->layers) {
        grow(layer.rgba, was, now, true);
        grow(layer.mask, was, now, false);
        for (LayerChannel& channel : layer.channels) grow(channel.image, now, true);
    }
    t->channels = old.channels;
    for (ChannelPlane& plane : t->channels) grow(plane.base, now, false), grow(plane.composite, now, false);
    t->activeLayer = old.activeLayer;
    t->heightNormalStrength = old.heightNormalStrength;
    t->ignoreVertexColor = old.ignoreVertexColor;
    m.texture = std::move(t);
}

// Pixels a side for one Part of several: `size` is the largest one's. A hinge with a texture as large as its chest's
// makes the model heavy and shows nothing more.
int textureSizeFor(float extent, float largest, int size) {
    for (float share = extent / std::max(largest, 1e-12f); size > 1024 && share <= 0.5f; share *= 2.0f) size /= 2;
    return size;
}
} // namespace

// project: {path, camera} paints one picture; {finish: true} fills what no picture saw. Shared: name (the layer), under (an
// "all around" run: a later side only fills what the earlier ones left), all (every shown Part, not just the active one),
// texture (pixels a side for a Part that has UVs: of the texture it gets, or the least of the one it has; 0: paint its points.
// With `all`, for the largest Part; smaller ones get less).
CommandResult Engine::project(const Json& request) {
    const bool finish = request["finish"].asBool(), under = request["under"].asBool();
    const std::string name = request["name"].asString().empty() ? "Picture" : request["name"].asString();
    const int most = request["texture"].isNumber() ? int(request["texture"].asNumber()) : 2048;
    std::vector<int> parts;
    for (int i = 0; i < doc_.partCount(); ++i) {
        const Part& part = doc_.parts[size_t(i)];
        if (request["all"].asBool() ? !part.visible : i != doc_.activePart) continue;
        if (doc_.partMesh(i).triangleCount() == 0) continue;
        bool linked = false; // (linked copies share their colour: painted once, on the first)
        for (int other : parts) linked = linked || doc_.parts[size_t(other)].data == part.data;
        if (!linked) parts.push_back(i);
    }
    if (parts.empty()) return {false, "There is no model to paint"};
    Shot shot;
    if (!finish) {
        std::string error;
        if (!Image::load(request["path"].asString(), shot.picture, error)) return {false, "The picture could not be read: " + error};
        const Camera cam = cameraFrom(request["camera"]);
        shot.toClip = cam.projection() * cam.view();
        shot.eye = cam.position(), shot.forward = cam.forward(), shot.ortho = cam.ortho;
        shot.lift = std::max(glm::length(shownBounds(doc_).extent()) * 0.0008f, 1e-6f);
        for (int i = 0; i < doc_.partCount(); ++i) {
            const Part& part = doc_.parts[size_t(i)];
            if (!part.visible || doc_.partMesh(i).triangleCount() == 0) continue;
            if (doc_.checkedOut(i)) doc_.syncBvh();
            shot.blockers.push_back({&doc_.partMesh(i), &doc_.partBvh(i), glm::inverse(part.transform)});
        }
    }
    const auto extentOf = [&](int i) { return glm::length(glm::mat3(doc_.parts[size_t(i)].transform) * doc_.partMesh(i).bounds().extent()); };
    float largest = 0.0f;
    for (int i : parts) largest = std::max(largest, extentOf(i));
    UndoBatchScope batch; // (several Parts: one undo)
    size_t painted = 0;
    for (int i : parts) {
        const int size = textureSizeFor(extentOf(i), largest, most);
        Mesh& m = doc_.partMesh(i);
        const glm::mat4 place = doc_.parts[size_t(i)].transform;
        const glm::mat3 turn(place);
        if (m.normals.size() != m.positions.size()) m.recomputeAllNormals();
        const auto pointAt = [&](uint32_t tri, const glm::vec2& b, glm::vec3& p, glm::vec3& n) {
            const auto& t = m.triangles[tri];
            const float b0 = 1.0f - b.x - b.y;
            p = glm::vec3(place * glm::vec4(m.positions[t.x] * b0 + m.positions[t.y] * b.x + m.positions[t.z] * b.y, 1.0f));
            n = glm::normalize(turn * (m.normals[t.x] * b0 + m.normals[t.y] * b.x + m.normals[t.z] * b.y));
        };
        std::atomic<size_t> count{0};
        const bool toTexture = m.hasUvs() && (hasTexture(m) || size > 0);
        if (toTexture) {
            UndoRecord undo = captureTexture(m, finish ? "Fill Unseen" : "Paint From Picture");
            if (!hasTexture(m)) {
                m.texture = makeTexture(size, size);
                if (m.hasColors()) {
                    m.paintToTexture = true;
                    vertexpaintToTexture(m);
                    m.texture->ignoreVertexColor = true; // (it is in the texture now: not twice)
                }
            } else if (!finish) growTexture(m, size);
            m.paintToTexture = true;
            PaintTexture& t = mutableTexture(m);
            const int layer = textureLayerFor(t, name);
            std::vector<uint8_t>& rgba = t.layers[size_t(layer)].rgba;
            if (!finish) {
                eachTexel(m, t, rgba, [&](uint32_t tri, const glm::vec2& b, glm::vec3& c, float& a) {
                    if (under && a > 0.995f) return false;
                    glm::vec3 p, n, rgb;
                    pointAt(tri, b, p, n);
                    const float w = shot.see(p, n, rgb);
                    if (w <= 0.0f) return false;
                    lay(c, a, rgb, w, under);
                    count.fetch_add(1, std::memory_order_relaxed);
                    return true;
                });
            } else {
                std::vector<glm::vec3> colour(m.vertexCount(), glm::vec3(0.0f));
                std::vector<float> weight(m.vertexCount(), 0.0f);
                for (size_t tri = 0; tri < m.triangles.size(); ++tri)
                    for (int k = 0; k < 3; ++k) {
                        const glm::vec2 uv = m.uvs[tri * 3 + size_t(k)];
                        const int x = std::clamp(int(uv.x * float(t.width)), 0, t.width - 1), y = std::clamp(int(uv.y * float(t.height)), 0, t.height - 1);
                        const uint8_t* p = rgba.data() + (size_t(y) * size_t(t.width) + size_t(x)) * 4;
                        const float a = float(p[3]) / 255.0f;
                        const uint32_t v = m.triangles[tri][k];
                        if (a > weight[v]) weight[v] = a, colour[v] = glm::vec3(p[0], p[1], p[2]) / 255.0f;
                    }
                if (spread(m, colour, weight))
                    eachTexel(m, t, rgba, [&](uint32_t tri, const glm::vec2& b, glm::vec3& c, float& a) {
                        if (a > 0.995f) return false;
                        const auto& v = m.triangles[tri];
                        lay(c, a, colour[v.x] * (1.0f - b.x - b.y) + colour[v.y] * b.x + colour[v.z] * b.y, 1.0f, true);
                        count.fetch_add(1, std::memory_order_relaxed);
                        return true;
                    });
            }
            compositeTextureAll(t);
            t.markAllDirty();
            m.facesDirty = true;
            finishTextureUndo(undo, m);
            if (count) doc_.partUndo(i).push(std::move(undo));
        } else {
            UndoRecord undo;
            undo.label = finish ? "Fill Unseen" : "Paint From Picture";
            undo.paint = std::make_unique<PaintStackUndo>(PaintStackUndo::capture(m));
            const size_t layersBefore = m.paintLayers.size();
            const int at = paintLayerFor(m, name);
            PaintLayer& layer = m.paintLayers[size_t(at)];
            const size_t nv = m.vertexCount();
            if (!finish) {
                parallelFor(nv, [&](size_t b, size_t e) {
                    for (size_t v = b; v < e; ++v) {
                        if (under && layer.alpha[v] > 0.995f) continue;
                        const glm::vec3 p(place * glm::vec4(m.positions[v], 1.0f)), n = glm::normalize(turn * m.normals[v]);
                        glm::vec3 rgb, c = linearToSrgb(layer.color[v]);
                        const float w = shot.see(p, n, rgb);
                        if (w <= 0.0f) continue;
                        lay(c, layer.alpha[v], rgb, w, under);
                        layer.color[v] = srgbToLinear(c);
                        count.fetch_add(1, std::memory_order_relaxed);
                    }
                }, 2048);
            } else {
                std::vector<glm::vec3> colour(nv);
                std::vector<float> weight = layer.alpha;
                for (size_t v = 0; v < nv; ++v) colour[v] = linearToSrgb(layer.color[v]);
                if (spread(m, colour, weight))
                    for (size_t v = 0; v < nv; ++v) {
                        if (layer.alpha[v] > 0.995f) continue;
                        glm::vec3 c = linearToSrgb(layer.color[v]);
                        lay(c, layer.alpha[v], colour[v], 1.0f, true);
                        layer.color[v] = srgbToLinear(c);
                        count.fetch_add(1, std::memory_order_relaxed);
                    }
            }
            compositePaintAll(m);
            if (count) doc_.partUndo(i).push(std::move(undo));
            else if (m.paintLayers.size() > layersBefore) { // nothing landed: the layer made for it goes again
                m.paintLayers.erase(m.paintLayers.begin() + at);
                m.activePaintLayer = std::min(m.activePaintLayer, int(m.paintLayers.size()) - 1);
                compositePaintAll(m);
            }
        }
        painted += count.load();
    }
    if (!painted) return {false, finish ? "There is nothing to fill" : "The picture reached none of the model"};
    return {true, finish ? "Filled what the pictures did not show" : "Painted from the picture"};
}

} // namespace sf
