// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/JoinIslands.h"

#include "core/UvInternal.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <queue>
#include <unordered_map>

namespace sf {

using namespace uvdetail;

namespace {

constexpr float kFar = 0.6f;       // a triangle stretched more than this is one somebody sees,
constexpr float kFarShare = 0.02f; // and this much of an island may be
constexpr int kSteps = 4;          // as-rigid-as-possible steps for a pair

float along(const glm::vec2& a, const glm::vec2& b, const glm::vec2& p) { return cross2(b - a, p - a); }

// Whether the border of a flat piece crosses itself. With no triangle turned over, a border that doesn't is all it takes for
// the piece to lie nowhere over itself.
bool crossesItself(const std::vector<std::pair<uint32_t, uint32_t>>& border, const std::vector<glm::vec2>& uv) {
    glm::vec2 lo(std::numeric_limits<float>::max()), hi(std::numeric_limits<float>::lowest());
    float length = 0.0f;
    for (const auto& [a, b] : border) lo = glm::min(lo, glm::min(uv[a], uv[b])), hi = glm::max(hi, glm::max(uv[a], uv[b])), length += glm::distance(uv[a], uv[b]);
    const glm::vec2 size = hi - lo;
    const float cell = std::max({length / float(border.size()), std::max(size.x, size.y) / 512.0f, 1e-20f});
    const int across = int(size.x / cell) + 1;
    std::unordered_map<int, std::vector<uint32_t>> cells;
    for (uint32_t i = 0; i < border.size(); ++i) {
        const auto [a, b] = border[i];
        const glm::vec2 p = uv[a], q = uv[b];
        const glm::ivec2 from((glm::min(p, q) - lo) / cell), to((glm::max(p, q) - lo) / cell);
        for (int y = from.y; y <= to.y; ++y)
            for (int x = from.x; x <= to.x; ++x) {
                std::vector<uint32_t>& here = cells[y * across + x];
                for (const uint32_t k : here) {
                    const auto [c, d] = border[k];
                    if (a == c || a == d || b == c || b == d) continue;
                    const glm::vec2 r = uv[c], s = uv[d];
                    if ((along(p, q, r) > 0.0f) != (along(p, q, s) > 0.0f) && (along(r, s, p) > 0.0f) != (along(r, s, q) > 0.0f)) return true;
                }
                here.push_back(i);
            }
    }
    return false;
}

struct Joiner {
    Mesh& mesh;
    const JoinIslandsOptions& options;
    std::vector<uint32_t> twin;
    std::vector<uint8_t> cut;                                  // per corner: its edge is a seam
    std::vector<uint32_t> island;                              // per triangle
    std::vector<std::vector<uint32_t>> triangles;              // per island (empty: joined to another)
    std::vector<std::unordered_map<uint32_t, float>> beside;   // per island: its neighbours, and how long the seam is
    std::vector<float> around;                                 // per island: the length of its border
    std::vector<uint32_t> changed;                             // per island: how often it grew
    std::vector<uint32_t> localOf;                             // per corner, for the piece looked at

    float edgeLength(uint32_t c) const {
        const glm::uvec3& t = mesh.triangles[c / 3];
        return glm::distance(mesh.positions[t[int(c % 3)]], mesh.positions[t[int((c + 1) % 3)]]);
    }

    bool join(uint32_t a, uint32_t b) {
        std::vector<uint32_t> all = triangles[a];
        all.insert(all.end(), triangles[b].begin(), triangles[b].end());
        if (all.size() > options.most) return false;
        // The points of the two as one piece. A point is shared by the corners the inner edges connect, not by every
        // triangle that touches it: a slit stays a slit.
        for (uint32_t i = 0; i < all.size(); ++i)
            for (uint32_t j = 0; j < 3; ++j) localOf[all[i] * 3 + j] = i * 3 + j;
        const auto inner = [&](uint32_t c) {
            const uint32_t d = twin[c];
            if (d == kNoCorner) return false;
            const uint32_t other = island[d / 3];
            return island[c / 3] == other ? !cut[c] : other == a || other == b;
        };
        DisjointSets corners(all.size() * 3);
        size_t open = 0;
        for (const uint32_t t : all)
            for (uint32_t c = t * 3; c < t * 3 + 3; ++c) {
                if (!inner(c)) {
                    ++open;
                    continue;
                }
                const uint32_t d = twin[c];
                corners.unite(localOf[c], localOf[cornerNext(d)]);
                corners.unite(localOf[cornerNext(c)], localOf[d]);
            }
        std::vector<uint32_t> point;
        const uint32_t points = corners.labels(point);
        if ((long long)points - (long long)(3 * all.size() + open) / 2 + (long long)all.size() != 1) return false; // (a ring or a bag, not a sheet)
        std::vector<glm::vec3> positions(points);
        std::vector<glm::uvec3> flat(all.size());
        std::vector<std::pair<uint32_t, uint32_t>> border;
        for (uint32_t i = 0; i < all.size(); ++i)
            for (uint32_t j = 0; j < 3; ++j) {
                const uint32_t c = all[i] * 3 + j;
                flat[i][int(j)] = point[i * 3 + j];
                positions[point[i * 3 + j]] = mesh.positions[mesh.triangles[all[i]][int(j)]];
                if (!inner(c)) border.push_back({point[i * 3 + j], point[i * 3 + (j + 1) % 3]});
            }
        std::vector<glm::vec2> uv;
        if (!flattenIsometric(positions, flat, uv, kSteps) || uv.size() != points) return false;

        double surface = 0.0, laid = 0.0;
        for (const glm::uvec3& t : flat) {
            surface += 0.5 * double(glm::length(glm::cross(positions[t.y] - positions[t.x], positions[t.z] - positions[t.x])));
            laid += 0.5 * double(cross2(uv[t.y] - uv[t.x], uv[t.z] - uv[t.x]));
        }
        if (!(surface > 0.0) || !(std::abs(laid) > 0.0)) return false;
        const float scale = float(std::sqrt(surface / std::abs(laid)));
        for (glm::vec2& p : uv) p = glm::vec2(laid < 0.0 ? -p.x : p.x, p.y) * scale;
        double mean = 0.0, far = 0.0;
        for (const glm::uvec3& t : flat) {
            const glm::vec3 e = positions[t.y] - positions[t.x], f = positions[t.z] - positions[t.x];
            const float side = glm::length(e), area = glm::length(glm::cross(e, f));
            if (!(area > 0.0f) || !(side > 0.0f)) continue; // (no area to be stretched)
            const glm::vec2 u = uv[t.y] - uv[t.x], v = uv[t.z] - uv[t.x];
            if (!(cross2(u, v) > 0.0f)) return false;
            const float x = glm::dot(e, f) / side, y = area / side;
            const glm::vec2 s = u / side, r = (v - s * x) / y; // the columns of the map from the surface to the layout
            const float sum = glm::dot(s, s) + glm::dot(r, r), det = cross2(s, r);
            const float root = std::sqrt(std::max(0.0f, sum * sum - 4.0f * det * det));
            const float longest = std::sqrt((sum + root) / 2.0f), shortest = det / std::max(longest, 1e-20f);
            const float worst = std::log2(std::max({longest, 1.0f / std::max(shortest, 1e-6f), 1.0f}));
            mean += double(area) * double(worst);
            if (worst > kFar) far += double(area);
        }
        if (mean > 2.0 * surface * double(options.stretch) || far > 2.0 * surface * double(kFarShare)) return false;
        if (options.fill > 0.0f) {
            std::vector<glm::vec2> rim;
            rim.reserve(border.size());
            for (const auto& [p, q] : border) rim.push_back(uv[p]);
            const float angle = minAreaRectAngle(rim), ca = std::cos(angle), sa = std::sin(angle);
            glm::vec2 lo(std::numeric_limits<float>::max()), hi(std::numeric_limits<float>::lowest());
            for (const glm::vec2& p : rim) {
                const glm::vec2 r = rotate(p, ca, sa);
                lo = glm::min(lo, r), hi = glm::max(hi, r);
            }
            if (surface < double(options.fill) * double(hi.x - lo.x) * double(hi.y - lo.y)) return false;
        }
        if (crossesItself(border, uv)) return false;

        // It holds: `b` becomes a part of `a`.
        for (uint32_t i = 0; i < all.size(); ++i)
            for (uint32_t j = 0; j < 3; ++j) mesh.uvs[all[i] * 3 + j] = uv[point[i * 3 + j]];
        for (const uint32_t t : triangles[b])
            for (uint32_t c = t * 3; c < t * 3 + 3; ++c)
                if (twin[c] != kNoCorner && island[twin[c] / 3] == a) cut[c] = cut[twin[c]] = 0;
        for (const uint32_t t : triangles[b]) island[t] = a;
        triangles[a] = std::move(all);
        std::vector<uint32_t>().swap(triangles[b]);
        around[a] += around[b] - 2.0f * beside[a][b];
        beside[a].erase(b);
        for (const auto& [other, length] : beside[b]) {
            if (other == a) continue;
            beside[a][other] += length;
            beside[other].erase(b);
            beside[other][a] = beside[a][other];
        }
        beside[b].clear();
        ++changed[a], ++changed[b];
        return true;
    }
};

} // namespace

bool joinIslands(Mesh& mesh, const JoinIslandsOptions& options, UvTopology& topo, JoinIslandsResult& result, const std::function<bool(float)>& progress) {
    result = {};
    const size_t nt = mesh.triangleCount();
    if (nt == 0 || mesh.uvs.size() != nt * 3) return false;
    const std::vector<glm::vec2> before = mesh.uvs;
    topo = buildUvTopology(mesh);
    result.before = result.after = topo.islandCount;
    Joiner j{mesh, options, topo.twin, topo.border, topo.island, {}, {}, {}, {}, {}};
    const uint32_t islands = topo.islandCount;
    j.triangles.resize(islands), j.beside.resize(islands), j.around.assign(islands, 0.0f), j.changed.assign(islands, 0), j.localOf.assign(nt * 3, 0);
    for (uint32_t t = 0; t < nt; ++t) j.triangles[j.island[t]].push_back(t);
    for (uint32_t i = 0; i < islands; ++i) { // to the size of the surface
        double surface = 0.0, laid = 0.0;
        for (const uint32_t t : j.triangles[i]) {
            const glm::uvec3& v = mesh.triangles[t];
            surface += double(glm::length(glm::cross(mesh.positions[v.y] - mesh.positions[v.x], mesh.positions[v.z] - mesh.positions[v.x])));
            laid += std::abs(double(cross2(mesh.uvs[t * 3 + 1] - mesh.uvs[t * 3], mesh.uvs[t * 3 + 2] - mesh.uvs[t * 3])));
        }
        const float scale = laid > 0.0 && surface > 0.0 ? float(std::sqrt(surface / laid)) : 1.0f;
        for (const uint32_t t : j.triangles[i])
            for (uint32_t c = t * 3; c < t * 3 + 3; ++c) mesh.uvs[c] *= scale;
    }
    struct Seam {
        float share; // of the smaller one's border
        uint32_t a, b, changedA, changedB;
        bool operator<(const Seam& o) const { return share != o.share ? share < o.share : a != o.a ? a > o.a : b > o.b; }
    };
    std::priority_queue<Seam> seams;
    const auto offer = [&](uint32_t a, uint32_t b, float length) {
        if (a > b) std::swap(a, b);
        seams.push({length / std::max(std::min(j.around[a], j.around[b]), 1e-20f), a, b, j.changed[a], j.changed[b]});
    };
    for (uint32_t c = 0; c < nt * 3; ++c) {
        const uint32_t a = j.island[c / 3], d = j.twin[c];
        if (!j.cut[c]) continue;
        const float length = j.edgeLength(c);
        j.around[a] += length;
        if (d != kNoCorner && j.island[d / 3] != a) j.beside[a][j.island[d / 3]] += length;
    }
    for (uint32_t a = 0; a < islands; ++a)
        for (const auto& [b, length] : j.beside[a])
            if (a < b) offer(a, b, length);

    using Clock = std::chrono::steady_clock;
    const Clock::time_point start = Clock::now();
    double told = 0.0;
    while (!seams.empty()) {
        const Seam s = seams.top();
        seams.pop();
        const double now = std::chrono::duration<double>(Clock::now() - start).count();
        if (now > options.seconds) break;
        if (now - told > 0.1) {
            told = now;
            if (progress && !progress(float(1.0 - std::exp(-3.0 * now / options.seconds)))) return mesh.uvs = before, false; // (nobody knows how many there will be)
        }
        if (j.changed[s.a] != s.changedA || j.changed[s.b] != s.changedB || !j.join(s.a, s.b)) continue;
        --result.after;
        for (const auto& [b, length] : j.beside[s.a]) offer(s.a, b, length);
    }

    // As buildUvTopology would tell them if they lay apart.
    std::vector<uint32_t> number(islands, ~0u);
    topo.islandCount = 0;
    for (uint32_t i = 0; i < islands; ++i)
        if (!j.triangles[i].empty()) number[i] = topo.islandCount++;
    DisjointSets corners(nt * 3);
    for (uint32_t c = 0; c < nt * 3; ++c) {
        const uint32_t d = j.twin[c];
        if (j.cut[c] || d == kNoCorner) continue;
        corners.unite(c, cornerNext(d));
        corners.unite(cornerNext(c), d);
    }
    topo.uvVertexCount = corners.labels(topo.uvVertex);
    topo.border = std::move(j.cut);
    topo.islandOffsets.assign(1, 0);
    topo.islandTriangles.clear();
    for (uint32_t i = 0; i < islands; ++i) {
        if (j.triangles[i].empty()) continue;
        for (const uint32_t t : j.triangles[i]) topo.island[t] = number[i];
        topo.islandTriangles.insert(topo.islandTriangles.end(), j.triangles[i].begin(), j.triangles[i].end());
        topo.islandOffsets.push_back(uint32_t(topo.islandTriangles.size()));
    }
    return true;
}

} // namespace sf
