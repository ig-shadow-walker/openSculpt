// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/TextureAtlas.h"

#include "core/Parallel.h"
#include "core/Parts.h"
#include "core/TextureTransfer.h"

#include <algorithm>
#include <atomic>
#include <array>
#include <cmath>
#include <cstring>
#include <limits>
#include <map>
#include <numeric>

namespace sf {

namespace {

constexpr uint32_t kNone = ~0u;
constexpr float kFold = 0.12f;      // a triangle turned further from its side than this (a cosine) is not laid out on it
constexpr int kIslandPad = 3;       // texels kept free around an island (the bake fills them from the island's edge)
constexpr uint32_t kSmallIsland = 24; // triangles: an island below this joins the one beside it where it fits

// The six sides: what is right and up on each, so that every island keeps its winding (right x up = the side).
struct Side {
    glm::vec3 normal, right, up;
};
const std::array<Side, 6> kSides = {{
    {{1, 0, 0}, {0, 0, -1}, {0, 1, 0}},
    {{-1, 0, 0}, {0, 0, 1}, {0, 1, 0}},
    {{0, 1, 0}, {1, 0, 0}, {0, 0, -1}},
    {{0, -1, 0}, {1, 0, 0}, {0, 0, 1}},
    {{0, 0, 1}, {1, 0, 0}, {0, 1, 0}},
    {{0, 0, -1}, {-1, 0, 0}, {0, 1, 0}},
}};

glm::vec3 unit(const glm::vec3& v) {
    const float l = glm::length(v);
    return l > 0.0f && std::isfinite(l) ? v / l : glm::vec3(0.0f);
}

// The triangle across each edge (kNone: none), three per triangle.
std::vector<uint32_t> neighbours(const Mesh& m) {
    const size_t nt = m.triangleCount(), nv = m.vertexCount();
    std::vector<uint32_t> start(nv + 1, 0), of(nt * 3);
    for (const glm::uvec3& t : m.triangles)
        for (int k = 0; k < 3; ++k) ++start[t[k] + 1];
    std::partial_sum(start.begin(), start.end(), start.begin());
    std::vector<uint32_t> at(start.begin(), start.end() - 1);
    for (uint32_t t = 0; t < nt; ++t)
        for (int k = 0; k < 3; ++k) of[at[m.triangles[t][k]]++] = t;
    std::vector<uint32_t> out(nt * 3, kNone);
    parallelFor(nt, [&](size_t b, size_t e) {
        for (size_t t = b; t < e; ++t)
            for (int k = 0; k < 3; ++k) {
                const uint32_t a = m.triangles[t][k], c = m.triangles[t][(k + 1) % 3];
                for (uint32_t i = start[a]; i < start[a + 1]; ++i) {
                    const glm::uvec3& o = m.triangles[of[i]];
                    if (of[i] != t && (o.x == c || o.y == c || o.z == c)) {
                        out[t * 3 + size_t(k)] = of[i];
                        break;
                    }
                }
            }
    });
    return out;
}

struct Island {
    uint8_t side = 0;
    std::vector<uint32_t> triangles;
    glm::vec2 lo{0.0f}, extent{0.0f};
};

struct Rect {
    int w = 0, h = 0, x = 0, y = 0;
};

// Rows of rectangles, the tallest first, each into the first row it fits. False when `size` is too small.
bool packRows(std::vector<Rect>& rects, int size) {
    std::vector<uint32_t> order(rects.size());
    std::iota(order.begin(), order.end(), 0u);
    std::stable_sort(order.begin(), order.end(), [&](uint32_t a, uint32_t b) { return rects[a].h > rects[b].h; });
    struct Row {
        int y, h, used;
    };
    std::vector<Row> rows;
    size_t open = 0; // (rows before this one are full)
    int bottom = 0;
    for (const uint32_t i : order) {
        Rect& r = rects[i];
        if (r.w > size) return false;
        size_t k = open;
        while (k < rows.size() && rows[k].used + r.w > size) ++k;
        if (k == rows.size()) {
            if (bottom + r.h > size) return false;
            rows.push_back({bottom, r.h, 0});
            bottom += r.h;
        }
        r.x = rows[k].used, r.y = rows[k].y;
        rows[k].used += r.w;
        while (open < rows.size() && rows[open].used + kIslandPad * 2 + 1 > size) ++open;
    }
    return true;
}

} // namespace

bool boxUv(const Mesh& mesh, int size, std::vector<glm::vec2>& uvs, int* islandCount) {
    const size_t nt = mesh.triangleCount();
    uvs.clear();
    if (islandCount) *islandCount = 0;
    if (nt == 0 || size < 16) return false;
    std::vector<glm::vec3> face(nt), soft(mesh.vertexCount(), glm::vec3(0.0f));
    for (size_t t = 0; t < nt; ++t) {
        const glm::uvec3& v = mesh.triangles[t];
        const glm::vec3 n = glm::cross(mesh.positions[v.y] - mesh.positions[v.x], mesh.positions[v.z] - mesh.positions[v.x]);
        for (int k = 0; k < 3; ++k) soft[v[k]] += n;
        face[t] = unit(n);
    }
    // Each triangle's side: the way the surface around it faces, unless the triangle itself is turned away from that.
    const auto turned = [&](size_t t, int side) { return glm::dot(face[t], kSides[size_t(side)].normal); };
    const auto facing = [&](const glm::vec3& n) {
        int best = 0;
        for (int s = 1; s < 6; ++s)
            if (glm::dot(n, kSides[size_t(s)].normal) > glm::dot(n, kSides[size_t(best)].normal)) best = s;
        return best;
    };
    std::vector<uint8_t> side(nt);
    parallelFor(nt, [&](size_t b, size_t e) {
        for (size_t t = b; t < e; ++t) {
            const glm::uvec3& v = mesh.triangles[t];
            const int around = facing(unit(soft[v.x]) + unit(soft[v.y]) + unit(soft[v.z]));
            side[t] = uint8_t(turned(t, around) > 0.3f ? around : facing(face[t]));
        }
    });
    std::vector<glm::vec3>().swap(soft);
    const std::vector<uint32_t> next = neighbours(mesh);
    // A triangle most of whose neighbours went to another side goes there too: the borders come out straighter.
    for (int pass = 0; pass < 6; ++pass) {
        const std::vector<uint8_t> was = side;
        parallelFor(nt, [&](size_t b, size_t e) {
            for (size_t t = b; t < e; ++t) {
                const uint32_t* n = &next[t * 3];
                for (int k = 0; k < 3; ++k) {
                    if (n[k] == kNone || n[(k + 1) % 3] == kNone) continue;
                    const uint8_t s = was[n[k]];
                    if (s != was[t] && s == was[n[(k + 1) % 3]] && turned(t, s) > 0.3f) side[t] = s;
                }
            }
        });
    }
    // Islands: triangles side by side on the same side. `open` marks the ones still to be placed.
    std::vector<uint32_t> islandOf(nt, kNone), queue;
    const auto flood = [&](uint32_t from, uint32_t id, std::vector<uint32_t>& out) {
        queue.assign(1, from);
        islandOf[from] = id;
        for (size_t i = 0; i < queue.size(); ++i)
            for (int k = 0; k < 3; ++k) {
                const uint32_t u = next[size_t(queue[i]) * 3 + size_t(k)];
                if (u == kNone || islandOf[u] != kNone || side[u] != side[from]) continue;
                islandOf[u] = id;
                queue.push_back(u);
            }
        out = queue;
    };
    for (int pass = 0; pass < 3; ++pass) { // specks join what is around them
        std::fill(islandOf.begin(), islandOf.end(), kNone);
        std::vector<uint32_t> list;
        uint32_t id = 0;
        size_t moved = 0;
        const std::vector<uint8_t> was = side;
        for (uint32_t t = 0; t < nt; ++t) {
            if (islandOf[t] != kNone) continue;
            flood(t, id++, list);
            if (list.size() >= kSmallIsland) continue;
            std::array<uint32_t, 6> touching{};
            for (const uint32_t u : list)
                for (int k = 0; k < 3; ++k)
                    if (const uint32_t o = next[size_t(u) * 3 + size_t(k)]; o != kNone && was[o] != was[t]) ++touching[was[o]];
            const int into = int(std::max_element(touching.begin(), touching.end()) - touching.begin());
            if (!touching[size_t(into)] || !std::all_of(list.begin(), list.end(), [&](uint32_t u) { return turned(u, into) > kFold; })) continue;
            // (after this pass: the flood above goes by what `side` says now)
            for (const uint32_t u : list) side[u] = uint8_t(into) | 0x80;
            ++moved;
        }
        for (uint8_t& s : side) s &= 0x7f;
        if (!moved) break;
    }

    const auto flat = [&](uint32_t t, int k, const Side& s) {
        const glm::vec3& p = mesh.positions[mesh.triangles[t][k]];
        return glm::vec2(glm::dot(p, s.right), glm::dot(p, s.up));
    };
    double area = 0.0;
    for (uint32_t t = 0; t < nt; ++t) {
        const Side& s = kSides[side[t]];
        const glm::vec2 a = flat(t, 0, s), b = flat(t, 1, s) - a, c = flat(t, 2, s) - a;
        area += 0.5 * std::abs(double(b.x) * double(c.y) - double(b.y) * double(c.x));
    }
    if (!(area > 0.0) || !std::isfinite(area)) return false;
    double scale = double(size) * std::sqrt(0.8 / area); // texels per unit, as if the islands filled 80%

    // One layer each: where a side sees the surface twice (a spiral, a folded edge), the second layer is an island of its own.
    std::vector<Island> islands;
    std::fill(islandOf.begin(), islandOf.end(), kNone);
    std::vector<float> depth;
    std::vector<uint32_t> todo(nt), left;
    std::iota(todo.begin(), todo.end(), 0u);
    for (int round = 0; !todo.empty(); ++round) {
        left.clear();
        const uint32_t firstOfRound = uint32_t(islands.size());
        for (const uint32_t from : todo) {
            if (islandOf[from] != kNone) continue;
            Island island;
            island.side = side[from];
            const uint32_t id = uint32_t(islands.size());
            flood(from, id, island.triangles);
            const Side& s = kSides[island.side];
            glm::vec2 lo(std::numeric_limits<float>::max()), hi(std::numeric_limits<float>::lowest());
            for (const uint32_t t : island.triangles)
                for (int k = 0; k < 3; ++k) {
                    const glm::vec2 p = flat(t, k, s);
                    lo = glm::min(lo, p), hi = glm::max(hi, p);
                }
            const double fit = std::min(scale, 4096.0 / std::max(double(std::max(hi.x - lo.x, hi.y - lo.y)), 1e-30));
            const int w = std::max(int(std::ceil(double(hi.x - lo.x) * fit)), 1), h = std::max(int(std::ceil(double(hi.y - lo.y) * fit)), 1);
            if (round < 6 && island.triangles.size() > 2) {
                depth.assign(size_t(w) * size_t(h), std::numeric_limits<float>::max());
                const float apart = float(2.0 / fit);
                const glm::vec2 cells = glm::vec2(float(fit)) / glm::vec2(float(w), float(h));
                std::vector<uint32_t> kept;
                kept.reserve(island.triangles.size());
                for (const uint32_t t : island.triangles) {
                    float d[3];
                    glm::vec2 p[3];
                    for (int k = 0; k < 3; ++k) {
                        d[k] = glm::dot(mesh.positions[mesh.triangles[t][k]], s.normal);
                        p[k] = (flat(t, k, s) - lo) * cells;
                    }
                    int over = 0, on = 0;
                    rasterizeUvTriangle(p[0], p[1], p[2], w, h, [&](int x, int y, float a, float b, float c) {
                        const float was = depth[size_t(y) * size_t(w) + size_t(x)];
                        ++on;
                        over += was != std::numeric_limits<float>::max() && std::abs(was - (d[0] * a + d[1] * b + d[2] * c)) > apart;
                    });
                    if (over * 4 > on) {
                        left.push_back(t);
                        continue;
                    }
                    rasterizeUvTriangle(p[0], p[1], p[2], w, h, [&](int x, int y, float a, float b, float c) {
                        depth[size_t(y) * size_t(w) + size_t(x)] = d[0] * a + d[1] * b + d[2] * c;
                    });
                    kept.push_back(t);
                }
                island.triangles = std::move(kept);
            }
            island.lo = lo, island.extent = hi - lo;
            islands.push_back(std::move(island));
        }
        (void)firstOfRound;
        for (const uint32_t t : left) islandOf[t] = kNone; // (the rest stay taken, so what is left falls into its own pieces)
        todo = left;
    }

    // Smaller until they fit: many islands need more room around them than their area says.
    const double asked = scale;
    std::vector<Rect> rects(islands.size());
    std::vector<uint8_t> lying(islands.size(), 0);
    bool fits = false;
    for (int tries = 0; tries < 120 && !fits; ++tries, scale *= fits ? 1.0 : 0.96) {
        for (size_t i = 0; i < islands.size(); ++i) {
            int w = int(std::ceil(double(islands[i].extent.x) * scale)) + 1, h = int(std::ceil(double(islands[i].extent.y) * scale)) + 1;
            lying[i] = h > w; // (turned a quarter: low rows waste less)
            if (lying[i]) std::swap(w, h);
            rects[i] = {w + kIslandPad * 2, h + kIslandPad * 2, 0, 0};
        }
        fits = packRows(rects, size);
        if (fits) break;
    }
    uvs.assign(nt * 3, glm::vec2(0.0f));
    for (size_t i = 0; i < islands.size(); ++i) {
        const Island& island = islands[i];
        const Side& s = kSides[island.side];
        for (const uint32_t t : island.triangles)
            for (int k = 0; k < 3; ++k) {
                glm::vec2 p = (flat(t, k, s) - island.lo) * float(scale);
                if (lying[i]) p = glm::vec2(p.y, island.extent.x * float(scale) - p.x);
                p += glm::vec2(float(rects[i].x + kIslandPad) + 0.5f, float(rects[i].y + kIslandPad) + 0.5f);
                uvs[size_t(t) * 3 + size_t(k)] = glm::clamp(p / float(size), glm::vec2(0.0f), glm::vec2(1.0f));
            }
    }
    if (islandCount) *islandCount = int(islands.size());
    return fits && scale > asked * 0.35;
}

bool hasVertexPaint(const Mesh& mesh) {
    return mesh.colors.size() == mesh.vertexCount() &&
           std::any_of(mesh.colors.begin(), mesh.colors.end(), [](const glm::vec3& c) { return glm::any(glm::lessThan(c, glm::vec3(0.998f))); });
}

// Four texels a point, on a layout that fills about a third of the texture.
int lookSize(size_t points) {
    int size = 512;
    while (size < kMaxLookSize && double(size) * double(size) * 0.3 < double(points) * 4.0) size *= 2;
    return size;
}

namespace {

// Texel (x, y) of channel `c`, 0..1 a component; the normals with what Height adds to them.
void channelTexel(const PaintTexture& t, Channel c, int x, int y, float v[4]) {
    if (c == Channel::Normal && channelEnabled(t, Channel::Height)) {
        const glm::vec3 n = effectiveNormalAt(t, x, y) * 0.5f + 0.5f;
        v[0] = n.x, v[1] = n.y, v[2] = n.z;
    } else {
        channelImage(t, c).values(x, y, v);
    }
}

// The channels of `t` as a file keeps them: Height as the normals it makes (all of them then have 8 bits a component).
uint32_t fileChannels(const PaintTexture& t) {
    uint32_t mask = enabledChannelMask(t);
    if (mask & channelBit(Channel::Height)) mask |= channelBit(Channel::Normal);
    return mask & ~(channelBit(Channel::Height) | channelBit(Channel::BaseColor));
}

// `s` with more texels (bilinear), its layers flattened.
std::shared_ptr<PaintTexture> enlarged(const PaintTexture& s, int width, int height) {
    auto t = makeTexture(width, height);
    const float sx = float(s.width) / float(width), sy = float(s.height) / float(height);
    const auto each = [&](int comps, auto&& read, uint8_t* out, int stride) {
        parallelFor(size_t(height), [&](size_t b, size_t e) {
            for (int y = int(b); y < int(e); ++y)
                for (int x = 0; x < width; ++x) {
                    const float fx = std::max((float(x) + 0.5f) * sx - 0.5f, 0.0f), fy = std::max((float(y) + 0.5f) * sy - 0.5f, 0.0f);
                    const int x0 = std::min(int(fx), s.width - 1), y0 = std::min(int(fy), s.height - 1);
                    const int x1 = std::min(x0 + 1, s.width - 1), y1 = std::min(y0 + 1, s.height - 1);
                    const float ax = fx - float(x0), ay = fy - float(y0);
                    float p[4] = {}, q[4] = {}, r[4] = {}, u[4] = {};
                    read(x0, y0, p), read(x1, y0, q), read(x0, y1, r), read(x1, y1, u);
                    uint8_t* o = out + (size_t(y) * size_t(width) + size_t(x)) * size_t(stride);
                    for (int k = 0; k < comps; ++k)
                        o[k] = uint8_t(std::lround(std::clamp((p[k] * (1 - ax) + q[k] * ax) * (1 - ay) + (r[k] * (1 - ax) + u[k] * ax) * ay, 0.0f, 1.0f) * 255.0f));
                }
        }, 32);
    };
    each(3, [&](int x, int y, float* v) {
        const uint8_t* p = &s.pixels[(size_t(y) * size_t(s.width) + size_t(x)) * 4];
        for (int k = 0; k < 3; ++k) v[k] = float(p[k]) / 255.0f;
    }, t->pixels.data(), 4);
    for (int c = 1; c < kChannelCount; ++c) {
        if (!(fileChannels(s) & (1u << c))) continue;
        setChannelEnabled(*t, Channel(c), true);
        const int comps = channelFormat(c).components;
        std::vector<uint8_t> dense(t->texelCount() * size_t(comps));
        each(comps, [&](int x, int y, float* v) { channelTexel(s, Channel(c), x, y, v); }, dense.data(), comps);
        t->channels[size_t(c)].base.assignDense(dense);
    }
    t->ignoreVertexColor = s.ignoreVertexColor;
    return t;
}

bool inUnitSquare(const std::vector<glm::vec2>& uvs) {
    return std::all_of(uvs.begin(), uvs.end(), [](const glm::vec2& u) { return u.x >= -1e-4f && u.y >= -1e-4f && u.x <= 1.0001f && u.y <= 1.0001f; });
}

// Whether the paint baked into `m`'s texture reads back on the surface: it doesn't where two places share a texel (a
// mirrored or stacked layout), nor where the layout gives a painted place too few of them.
bool readsBack(const Mesh& m) {
    std::atomic<size_t> wrong{0};
    parallelFor(m.triangleCount(), [&](size_t b, size_t e) {
        size_t n = 0;
        for (size_t t = b; t < e; ++t) {
            const glm::uvec3& v = m.triangles[t];
            const glm::vec3 want = linearToSrgb((m.colorAt(v.x) + m.colorAt(v.y) + m.colorAt(v.z)) / 3.0f);
            const glm::vec3 got = linearToSrgb(sampleTexture(*m.texture, (m.uvs[t * 3] + m.uvs[t * 3 + 1] + m.uvs[t * 3 + 2]) / 3.0f));
            n += glm::any(glm::greaterThan(glm::abs(want - got), glm::vec3(0.08f)));
        }
        wrong += n;
    });
    return wrong * 50 < m.triangleCount();
}

void layOut(Mesh& m, int size) {
    std::vector<glm::vec2> uvs;
    while (!boxUv(m, size, uvs) && size < kMaxLookSize) size *= 2;
    m.uvs = std::move(uvs);
    m.texture = makeTexture(size, size);
}

bool oneColour(const Mesh& m) {
    return std::all_of(m.colors.begin(), m.colors.end(), [&](const glm::vec3& c) { return glm::all(glm::lessThan(glm::abs(c - m.colors.front()), glm::vec3(1e-4f))); });
}

// The colours of `m`'s points on its layout, as a texture of this size.
std::shared_ptr<PaintTexture> tint(const Mesh& m, int width, int height) {
    Mesh t;
    t.positions = m.positions, t.triangles = m.triangles, t.colors = m.colors, t.uvs = m.uvs;
    t.texture = makeTexture(width, height);
    vertexpaintToTexture(t);
    return t.texture;
}

} // namespace

void paintIntoTexture(Mesh& m, bool always) {
    const bool painted = hasVertexPaint(m);
    if (hasTexture(m)) {
        if (painted && !m.texture->ignoreVertexColor) {
            // Paint finer than a small texture gets the room it needs (within reason: the picture under it has no more to show).
            const int side = std::max(m.texture->width, m.texture->height), want = oneColour(m) ? 0 : std::min(lookSize(m.vertexCount()), 2048);
            if (side < want) m.texture = enlarged(*m.texture, m.texture->width * (want / side), m.texture->height * (want / side));
            std::shared_ptr<PaintTexture> over = tint(m, m.texture->width, m.texture->height);
            {
                Mesh probe;
                probe.positions = m.positions, probe.triangles = m.triangles, probe.colors = m.colors, probe.uvs = m.uvs, probe.texture = over;
                if (!readsBack(probe)) {
                    std::vector<glm::vec2> uvs;
                    boxUv(m, std::min(m.texture->width, m.texture->height), uvs);
                    setUvsKeepingTexture(m, std::move(uvs));
                    over = tint(m, m.texture->width, m.texture->height);
                }
            }
            const std::shared_ptr<PaintTexture> out = cloneTexture(*m.texture);
            std::array<float, 256> linear;
            for (int i = 0; i < 256; ++i) linear[size_t(i)] = srgbToLinear(glm::vec3(float(i) / 255.0f)).x;
            parallelFor(out->texelCount(), [&](size_t b, size_t e) {
                for (size_t i = b; i < e; ++i) {
                    const uint8_t* c = &over->pixels[i * 4];
                    if (c[0] == 255 && c[1] == 255 && c[2] == 255) continue;
                    uint8_t* p = &out->pixels[i * 4];
                    const glm::vec3 v = linearToSrgb(glm::vec3(linear[p[0]] * linear[c[0]], linear[p[1]] * linear[c[1]], linear[p[2]] * linear[c[2]]));
                    for (int k = 0; k < 3; ++k) p[k] = uint8_t(std::lround(std::clamp(v[k], 0.0f, 1.0f) * 255.0f));
                }
            });
            m.texture = out; // (only `pixels`, what is shown and exported: the layers below stay as they were painted)
        }
    } else if (painted || always) {
        m.texture.reset();
        // One colour all over takes no more than the smallest one, however many points it has.
        const int size = !painted || oneColour(m) ? 512 : lookSize(m.vertexCount());
        const bool own = m.uvs.size() == m.triangleCount() * 3 && inUnitSquare(m.uvs);
        if (own) m.texture = makeTexture(size, size);
        else layOut(m, size);
        if (painted) {
            m.paintToTexture = true;
            vertexpaintToTexture(m);
            if (own && !readsBack(m)) {
                layOut(m, size);
                vertexpaintToTexture(m);
            }
        }
        m.facesDirty = true;
    }
    if (hasTexture(m) || !painted) m.clearColors();
}

namespace {

// Brings each triangle's corners into 0..1 by whole steps (a texture repeats). False when one spans more than a step.
bool stepIntoSquare(std::vector<glm::vec2>& uvs) {
    constexpr float slack = 0.01f;
    bool whole = true;
    for (size_t t = 0; t + 2 < uvs.size(); t += 3)
        for (int a = 0; a < 2; ++a) {
            const float lo = std::min({uvs[t][a], uvs[t + 1][a], uvs[t + 2][a]}), hi = std::max({uvs[t][a], uvs[t + 1][a], uvs[t + 2][a]});
            if (lo >= -slack && hi <= 1.0f + slack) continue;
            const float step = std::floor(lo + slack);
            for (int k = 0; k < 3; ++k) uvs[t + size_t(k)][a] -= step;
            whole = whole && hi - step <= 1.0f + slack;
        }
    return whole;
}

// `scale` of the source's texels to one of ours: more of them averaged, so a smaller copy doesn't sparkle.
template <class Read>
void average(int x, int y, float stepX, float stepY, int comps, Read&& read, float* out) {
    const int nx = std::clamp(int(std::ceil(stepX - 0.01f)), 1, 8), ny = std::clamp(int(std::ceil(stepY - 0.01f)), 1, 8);
    for (int k = 0; k < comps; ++k) out[k] = 0.0f;
    for (int j = 0; j < ny; ++j)
        for (int i = 0; i < nx; ++i) {
            float v[4] = {};
            read((float(x) + (float(i) + 0.5f) / float(nx)) * stepX, (float(y) + (float(j) + 0.5f) / float(ny)) * stepY, v);
            for (int k = 0; k < comps; ++k) out[k] += v[k];
        }
    for (int k = 0; k < comps; ++k) out[k] /= float(nx * ny);
}

} // namespace

Mesh mergeWithLooks(const std::vector<const Mesh*>& parts) {
    Mesh out = mergeMeshes(parts);
    if (std::none_of(parts.begin(), parts.end(), [](const Mesh* m) { return hasTexture(*m); })) return out;
    PackedTextures packed = packTextures(parts);
    if (!packed.texture) return out;
    out.uvs = std::move(packed.uvs);
    out.texture = std::move(packed.texture);
    out.facesDirty = true;
    return out;
}

PackedTextures packTextures(const std::vector<const Mesh*>& parts, int maxSize) {
    PackedTextures out;
    struct Source {
        std::shared_ptr<const PaintTexture> texture;
        std::vector<glm::vec2> uvs;
        size_t tile = 0;
    };
    std::vector<Source> sources;
    std::vector<const PaintTexture*> tiles;
    std::vector<std::shared_ptr<const PaintTexture>> held;
    for (const Mesh* m : parts) {
        Source s;
        if (hasTexture(*m)) {
            s.texture = m->texture, s.uvs = m->uvs;
            if (!stepIntoSquare(s.uvs)) { // it repeats: laid out anew, each place with its own texels
                Mesh again;
                again.positions = m->positions, again.triangles = m->triangles, again.normals = m->normals, again.uvs = m->uvs, again.texture = m->texture;
                std::vector<glm::vec2> uvs;
                boxUv(again, std::min({m->texture->width, m->texture->height, maxSize}), uvs);
                if (std::shared_ptr<PaintTexture> t = retargetTexture(again, uvs)) s.texture = std::move(t), s.uvs = std::move(uvs);
            }
        } else {
            s.texture = makeTexture(16, 16), s.uvs.assign(m->triangleCount() * 3, glm::vec2(0.5f));
        }
        const auto known = std::find(tiles.begin(), tiles.end(), s.texture.get()); // (one texture for several parts stays one)
        s.tile = size_t(known - tiles.begin());
        if (known == tiles.end()) tiles.push_back(s.texture.get()), held.push_back(s.texture);
        sources.push_back(std::move(s));
    }
    if (tiles.empty()) return out;
    size_t corners = 0;
    for (const Source& s : sources) corners += s.uvs.size();
    out.uvs.reserve(corners);
    if (tiles.size() == 1) {
        out.texture = std::const_pointer_cast<PaintTexture>(held.front()); // (nothing to pack: shared, as copies of a mesh share it)
        for (Source& s : sources) out.uvs.insert(out.uvs.end(), s.uvs.begin(), s.uvs.end());
        return out;
    }

    double area = 0.0;
    int widest = 1;
    std::vector<glm::ivec2> room(tiles.size()); // (a texture of one colour needs next to none)
    for (size_t i = 0; i < tiles.size(); ++i) {
        const PaintTexture& t = *tiles[i];
        bool one = !hasMaterialChannels(t);
        for (size_t p = 4; one && p < t.pixels.size(); p += 4) one = std::memcmp(&t.pixels[p], &t.pixels[0], 3) == 0;
        room[i] = one ? glm::ivec2(8) : glm::ivec2(t.width, t.height);
        area += double(room[i].x) * double(room[i].y), widest = std::max({widest, room[i].x, room[i].y});
    }
    int size = 256;
    while (size < maxSize && (double(size) * double(size) < area || size < widest)) size *= 2;
    std::vector<Rect> rects(tiles.size());
    for (double scale = 1.0;; scale *= 0.97) {
        for (size_t i = 0; i < tiles.size(); ++i)
            rects[i] = {std::clamp(int(std::lround(double(room[i].x) * scale)), 4, size), std::clamp(int(std::lround(double(room[i].y) * scale)), 4, size), 0, 0};
        if (packRows(rects, size)) break;
        if (size < maxSize) size *= 2, scale = 1.0 / 0.97;
        else if (scale < 0.02) return out;
    }

    out.texture = makeTexture(size, size);
    PaintTexture& t = *out.texture;
    uint32_t channels = 0;
    for (const PaintTexture* one : tiles) channels |= fileChannels(*one);
    const auto eachTexel = [&](const auto& fn) { // fn(tile, x, y in it, index in ours)
        for (size_t i = 0; i < tiles.size(); ++i)
            parallelFor(size_t(rects[i].h), [&](size_t b, size_t e) {
                for (int y = int(b); y < int(e); ++y)
                    for (int x = 0; x < rects[i].w; ++x) fn(i, x, y, size_t(rects[i].y + y) * size_t(size) + size_t(rects[i].x + x));
            }, 32);
    };
    eachTexel([&](size_t i, int x, int y, size_t at) {
        const PaintTexture& s = *tiles[i];
        const auto read = [&](float fx, float fy, float* v) {
            const uint8_t* p = &s.pixels[(size_t(std::clamp(int(fy), 0, s.height - 1)) * size_t(s.width) + size_t(std::clamp(int(fx), 0, s.width - 1))) * 4];
            for (int k = 0; k < 3; ++k) v[k] = float(p[k]);
        };
        float v[4];
        average(x, y, float(s.width) / float(rects[i].w), float(s.height) / float(rects[i].h), 3, read, v);
        for (int k = 0; k < 3; ++k) t.pixels[at * 4 + size_t(k)] = uint8_t(std::lround(v[k]));
    });
    for (int c = 1; c < kChannelCount; ++c) {
        if (!(channels & (1u << c))) continue;
        setChannelEnabled(t, Channel(c), true);
        const ChannelFormat& f = channelFormat(c);
        std::vector<uint8_t> dense = t.channels[size_t(c)].base.dense();
        eachTexel([&](size_t i, int x, int y, size_t at) {
            const PaintTexture& s = *tiles[i];
            if (!(fileChannels(s) & (1u << c))) return;
            const auto read = [&](float fx, float fy, float* v) {
                channelTexel(s, Channel(c), std::clamp(int(fx), 0, s.width - 1), std::clamp(int(fy), 0, s.height - 1), v);
            };
            float v[4];
            average(x, y, float(s.width) / float(rects[i].w), float(s.height) / float(rects[i].h), f.components, read, v);
            for (int k = 0; k < f.components; ++k) dense[at * size_t(f.components) + size_t(k)] = uint8_t(std::lround(std::clamp(v[k], 0.0f, 1.0f) * 255.0f));
        });
        t.channels[size_t(c)].base.assignDense(dense);
    }
    t.markAllDirty();
    for (const Source& s : sources) {
        const Rect& r = rects[s.tile];
        const glm::vec2 from(float(r.x), float(r.y)), room(float(r.w), float(r.h));
        for (const glm::vec2& uv : s.uvs) // (half a texel in from the edge: the one beyond it is another picture's)
            out.uvs.push_back((from + glm::clamp(uv * room, glm::vec2(0.5f), room - 0.5f)) / float(size));
    }
    return out;
}

} // namespace sf
