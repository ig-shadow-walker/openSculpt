// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/Retopologize.h"

#include "core/AutoUv.h"
#include "core/Decimate.h"
#include "core/Parallel.h"
#include "core/QRemesh.h"
#include "core/SurfaceQuery.h"
#include "core/TextureAtlas.h"
#include "core/TextureTransfer.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <mutex>

namespace sf {

namespace {

// What Quad Remesh works from. Its field solve takes memory with the triangles (196k needed over 3 GB for four meshes
// at once, more than a tab has), and a target this low doesn't see more than a few triangles a quad anyway.
constexpr size_t kMostSource = 120'000, kPerQuad = 14, kLeastSource = 40'000;
constexpr double kUvSeconds = 25.0; // then the quick layout: more seams, but always there
// What even quads may lose. Solid shapes lose under 1% (a statue 0.1, a coat 0.5), layered ones 5 to 15 (boots with
// straps, a witch in a cape, a woven chair) and look broken; nothing measured lay between.
constexpr float kMostLost = 0.03f;
constexpr float kNear = 0.006f; // "near by", in bounding-box diagonals

Mesh bare(const Mesh& m) {
    Mesh out;
    out.positions = m.positions;
    out.triangles = m.triangles;
    out.rebuildTopology();
    out.recomputeAllNormals();
    return out;
}

// About `want` quads and triangles on the surface itself.
Mesh followSurface(const Mesh& source, size_t want) {
    Mesh out;
    size_t triangles = want * 17 / 10; // (about four in five find a partner)
    for (int pass = 0; pass < 3; ++pass) {
        out = source.triangleCount() > triangles ? decimate(source, triangles) : source;
        pairIntoQuads(out);
        const size_t faces = out.triangleCount() - out.quadCount();
        if (faces <= want + want / 20) break;
        triangles = size_t(double(out.triangleCount()) * double(want) / double(faces));
    }
    return out;
}

} // namespace

size_t pairAsIn(Mesh& mesh, const Mesh& quads) {
    if (mesh.triangleCount() == 0 || !quads.hasQuads()) return 0;
    const AABB here = mesh.bounds(), there = quads.bounds();
    const glm::vec3 size = here.extent(), old = there.extent();
    const float side = std::max({size.x, size.y, size.z}), oldSide = std::max({old.x, old.y, old.z});
    if (!(side > 0.0f) || !(oldSide > 0.0f)) return 0;
    if (glm::length(size / side - old / oldSide) > 1e-3f) return 0; // (turned over on the way: not the same corners)
    // Which point of `mesh` each of theirs is: the nearest within a small part of the box.
    constexpr float kCell = 1.0f / 2048.0f, kSame = 1e-4f;
    const auto cellOf = [](const glm::ivec3& c) { return (uint64_t(uint32_t(c.x + 4)) << 42) | (uint64_t(uint32_t(c.y + 4)) << 21) | uint64_t(uint32_t(c.z + 4)); };
    std::vector<glm::vec3> at(mesh.vertexCount());
    std::vector<std::pair<uint64_t, uint32_t>> cells(mesh.vertexCount());
    for (uint32_t v = 0; v < mesh.vertexCount(); ++v) {
        at[v] = (mesh.positions[v] - here.min) / side;
        cells[v] = {cellOf(glm::ivec3(glm::floor(at[v] / kCell))), v};
    }
    std::sort(cells.begin(), cells.end());
    std::vector<uint32_t> as(quads.vertexCount(), ~0u);
    for (uint32_t v = 0; v < quads.vertexCount(); ++v) {
        const glm::vec3 p = (quads.positions[v] - there.min) / oldSide;
        const glm::ivec3 lo(glm::floor((p - kSame) / kCell)), hi(glm::floor((p + kSame) / kCell));
        float best = kSame;
        for (int z = lo.z; z <= hi.z; ++z)
            for (int y = lo.y; y <= hi.y; ++y)
                for (int x = lo.x; x <= hi.x; ++x) {
                    const uint64_t cell = cellOf({x, y, z});
                    for (auto i = std::lower_bound(cells.begin(), cells.end(), std::pair{cell, 0u}); i != cells.end() && i->first == cell; ++i)
                        if (const float d = glm::distance(at[i->second], p); d <= best) best = d, as[v] = i->second;
                }
    }
    using Corners = std::array<uint32_t, 3>;
    const auto sorted = [](uint32_t a, uint32_t b, uint32_t c) {
        Corners k{a, b, c};
        std::sort(k.begin(), k.end());
        return k;
    };
    std::vector<std::pair<Corners, uint32_t>> triangles(mesh.triangleCount());
    for (uint32_t t = 0; t < mesh.triangleCount(); ++t) triangles[t] = {sorted(mesh.triangles[t].x, mesh.triangles[t].y, mesh.triangles[t].z), t};
    std::sort(triangles.begin(), triangles.end());
    const auto find = [&](uint32_t a, uint32_t b, uint32_t c) {
        const Corners k = sorted(a, b, c);
        const auto i = std::lower_bound(triangles.begin(), triangles.end(), std::pair{k, 0u});
        return i != triangles.end() && i->first == k ? i->second : Mesh::kNoQuad;
    };
    size_t paired = 0;
    for (uint32_t t = 0; t < quads.triangleCount(); ++t) {
        const uint32_t u = quads.quadPartnerAt(t);
        if (u == Mesh::kNoQuad || u < t) continue;
        // a and c: the ends of the edge the halves share, b and d across from it.
        const glm::uvec3 &p = quads.triangles[t], &q = quads.triangles[u];
        const auto in = [](const glm::uvec3& tri, uint32_t v) { return tri.x == v || tri.y == v || tri.z == v; };
        int k = 0;
        while (k < 3 && in(q, p[k])) ++k;
        int l = 0;
        while (l < 3 && in(p, q[l])) ++l;
        if (k == 3 || l == 3) continue;
        const uint32_t a = as[p[(k + 1) % 3]], b = as[p[k]], c = as[p[(k + 2) % 3]], d = as[q[l]];
        if (a == ~0u || b == ~0u || c == ~0u || d == ~0u) continue;
        uint32_t first = find(a, b, c), second = find(a, c, d); // (cut the same way, or across)
        if (first == Mesh::kNoQuad || second == Mesh::kNoQuad) first = find(a, b, d), second = find(b, c, d);
        if (first == Mesh::kNoQuad || second == Mesh::kNoQuad || first == second) continue;
        if (mesh.quadPartnerAt(first) != Mesh::kNoQuad || mesh.quadPartnerAt(second) != Mesh::kNoQuad) continue;
        mesh.pairQuad(first, second);
        ++paired;
    }
    return paired;
}

float lostSurface(const Mesh& source, const Mesh& result, float within) {
    if (source.triangleCount() == 0 || result.triangleCount() == 0) return 1.0f;
    glm::vec3 lo(std::numeric_limits<float>::max()), hi(std::numeric_limits<float>::lowest());
    for (const glm::vec3& p : source.positions) lo = glm::min(lo, p), hi = glm::max(hi, p);
    const float reach = std::max(within, kNear * glm::length(hi - lo));
    TriangleBVH there;
    there.build(result);
    const size_t step = source.triangleCount() / 100'000 + 1; // (a dense sculpt says it with a part of its triangles)
    std::mutex sum;
    double all = 0.0, lost = 0.0;
    parallelFor(source.triangleCount() / step, [&](size_t b, size_t e) {
        double a = 0.0, l = 0.0;
        for (size_t k = b; k < e; ++k) {
            const glm::uvec3& t = source.triangles[k * step];
            const glm::vec3 &p = source.positions[t.x], &q = source.positions[t.y], &r = source.positions[t.z];
            const glm::vec3 n = glm::cross(q - p, r - p);
            const float area = glm::length(n);
            if (!(area > 0.0f)) continue;
            const FacingFilter alike{n / area, within > 0.0f ? -2.0f : 0.3f};
            SurfaceHit hit;
            a += area;
            if (!there.closestPoint((p + q + r) / 3.0f, reach, hit, &alike)) l += area;
        }
        const std::lock_guard lock(sum);
        all += a, lost += l;
    }, 2000);
    return all > 0.0 ? float(lost / all) : 1.0f;
}

void pairIntoQuads(Mesh& mesh) {
    mesh.clearQuads();
    struct Side {
        uint64_t edge;
        uint32_t triangle, corner; // the corner across from the edge
    };
    std::vector<Side> sides;
    sides.reserve(mesh.triangleCount() * 3);
    for (uint32_t t = 0; t < mesh.triangleCount(); ++t)
        for (int k = 0; k < 3; ++k) {
            const uint32_t a = mesh.triangles[t][(k + 1) % 3], b = mesh.triangles[t][(k + 2) % 3];
            sides.push_back({uint64_t(std::min(a, b)) << 32 | std::max(a, b), t, mesh.triangles[t][k]});
        }
    std::sort(sides.begin(), sides.end(), [](const Side& a, const Side& b) { return a.edge != b.edge ? a.edge < b.edge : a.triangle < b.triangle; });
    struct Pair {
        float badness;
        uint32_t t, u;
    };
    std::vector<Pair> pairs;
    for (size_t i = 0, end = 0; i < sides.size(); i = end) {
        for (end = i + 1; end < sides.size() && sides[end].edge == sides[i].edge; ++end) {}
        if (end - i != 2 || mesh.quadDiagonal(sides[i].triangle, sides[i + 1].triangle) < 0) continue;
        const glm::vec3 c[4] = {mesh.positions[sides[i].corner], mesh.positions[uint32_t(sides[i].edge >> 32)],
                                mesh.positions[sides[i + 1].corner], mesh.positions[uint32_t(sides[i].edge)]};
        glm::vec3 n[4];
        float slant = 0.0f; // of its worst corner: the cosine, 0 is square
        bool fine = true;
        for (int k = 0; k < 4 && fine; ++k) {
            const glm::vec3 to = c[(k + 1) % 4] - c[k], from = c[(k + 3) % 4] - c[k];
            const float lengths = glm::length(to) * glm::length(from);
            n[k] = glm::cross(to, from);
            const float area = glm::length(n[k]);
            fine = lengths > 0.0f && area > 1e-3f * lengths;
            if (!fine) break;
            n[k] /= area;
            slant = std::max(slant, std::abs(glm::dot(to, from)) / lengths);
            fine = slant < 0.95f && glm::dot(n[0], n[k]) > 0.7f; // (convex and flat: every corner turns the same way)
        }
        if (fine) pairs.push_back({slant + 2.0f - glm::dot(n[0], n[2]) - glm::dot(n[1], n[3]), sides[i].triangle, sides[i + 1].triangle});
    }
    // The triangle with the fewest partners left chooses first, or it ends up alone: best first left half of them so.
    std::vector<std::array<std::pair<uint32_t, float>, 3>> partners(mesh.triangleCount());
    std::vector<uint8_t> left(mesh.triangleCount(), 0), taken(mesh.triangleCount(), 0);
    for (const Pair& p : pairs) partners[p.t][left[p.t]++] = {p.u, p.badness}, partners[p.u][left[p.u]++] = {p.t, p.badness};
    const std::vector<uint8_t> count = left;
    std::array<std::vector<uint32_t>, 4> waiting; // by how many partners were left when it was put there
    for (uint32_t t = 0; t < mesh.triangleCount(); ++t) waiting[left[t]].push_back(t);
    std::reverse(waiting[2].begin(), waiting[2].end()), std::reverse(waiting[3].begin(), waiting[3].end()); // (from the back: in order)
    for (int n = 1; n < 4;) {
        if (waiting[size_t(n)].empty()) {
            ++n;
            continue;
        }
        const uint32_t t = waiting[size_t(n)].back();
        waiting[size_t(n)].pop_back();
        if (taken[t] || left[t] != n) continue; // (it waits elsewhere since)
        const std::pair<uint32_t, float>* best = nullptr;
        for (int k = 0; k < count[t]; ++k)
            if (const auto& p = partners[t][size_t(k)]; !taken[p.first] && (!best || p.second < best->second)) best = &p;
        taken[t] = taken[best->first] = 1;
        mesh.pairQuad(t, best->first);
        for (const uint32_t u : {t, best->first})
            for (int k = 0; k < count[u]; ++k)
                if (const uint32_t w = partners[u][size_t(k)].first; !taken[w] && --left[w] > 0) waiting[left[w]].push_back(w), n = std::min(n, int(left[w]));
    }
}

void quadsFirst(Mesh& mesh) {
    if (!mesh.hasQuads()) return;
    std::vector<glm::uvec3> quads, rest;
    for (uint32_t t = 0; t < mesh.triangleCount(); ++t) {
        const uint32_t u = mesh.quadPartnerAt(t);
        if (u == Mesh::kNoQuad) rest.push_back(mesh.triangles[t]);
        else if (t < u) quads.push_back(mesh.triangles[t]), quads.push_back(mesh.triangles[u]);
    }
    const auto neighbours = [](const glm::uvec3& a, const glm::uvec3& b) {
        int shared = 0;
        for (int i = 0; i < 3; ++i)
            for (int k = 0; k < 3; ++k) shared += a[i] == b[k];
        return shared > 1;
    };
    std::vector<glm::uvec3> apart, stuck;
    for (size_t i = 0; i < rest.size(); ++i) {
        size_t k = i;
        while (k < rest.size() && !apart.empty() && neighbours(apart.back(), rest[k])) ++k;
        if (k == rest.size()) { // only its neighbours are left: they go where there is room for them
            stuck.assign(rest.begin() + std::ptrdiff_t(i), rest.end());
            break;
        }
        std::swap(rest[i], rest[k]);
        apart.push_back(rest[i]);
    }
    for (const glm::uvec3& t : stuck) {
        size_t k = 0;
        while (k < apart.size() && (neighbours(apart[k], t) || (k > 0 && neighbours(apart[k - 1], t)))) ++k;
        apart.insert(apart.begin() + std::ptrdiff_t(k), t);
    }
    const size_t paired = quads.size();
    quads.insert(quads.end(), apart.begin(), apart.end());
    mesh.clearQuads();
    mesh.triangles = std::move(quads);
    mesh.rebuildTopology();
    for (uint32_t t = 0; t < paired; t += 2) mesh.pairQuad(t, t + 1);
}

bool retopologize(Mesh source, const RetopologizeOptions& options, Mesh& out, std::string& error, const RetopologizeProgress& progress,
                  RetopologizeReport* report) {
    if (report) *report = {};
    const auto at = [&](float from, float to) {
        return [&progress, from, to](float f) { return !progress || progress(from + (to - from) * std::clamp(f, 0.0f, 1.0f)); };
    };
    const auto cancelled = [&](float f) { return at(0, 1)(f) ? false : (error = "Cancelled", true); };
    if (source.triangleCount() == 0) return error = "The model is empty", false;
    if (cancelled(0.01f)) return false;

    // The points along texture seams are separate in most files: left apart, the surface tears there.
    QRemeshCommandPlan plan;
    plan.source = bare(source);
    weldSeamsFirst(plan.source);
    const size_t want = size_t(std::max(options.polygons, 16));
    if (options.quads) {
        const size_t most = std::clamp(want * kPerQuad, kLeastSource, kMostSource);
        Mesh whole;
        if (plan.source.triangleCount() > most) whole = std::move(plan.source), plan.source = decimate(whole, most);
        if (cancelled(0.08f)) return false;
        plan.options.targetQuads = int(want);
        plan.options.measureQuality = false;
        plan.options.keepScraps = true; // (generated models are often a hundred loose pieces)
        plan.options.guides = options.guides;
        plan.keepTexture = false;
        QRemeshCommandResult done;
        const bool even = runQRemeshCommand(plan, done, error, at(0.08f, 0.7f));
        if (cancelled(0.7f)) return false;
        const Mesh& original = whole.triangleCount() ? whole : plan.source;
        const float lost = even ? lostSurface(original, done.out) : 1.0f;
        out = lost > kMostLost ? followSurface(original, want) : std::move(done.out);
        if (report) *report = {lost, lost > kMostLost};
        quadsFirst(out);
        error.clear();
    } else {
        out = plan.source.triangleCount() > want ? decimate(plan.source, want) : std::move(plan.source);
    }
    plan.source = Mesh();
    if (out.triangleCount() == 0) return error = "Nothing was left of the model", false;
    if (cancelled(0.72f)) return false;

    if (!layAndBake(source, out, options.bake, error, at(0.72f, 1.0f))) return false;
    return !cancelled(1.0f);
}

bool layAndBake(Mesh& source, Mesh& out, bool look, std::string& error, const RetopologizeProgress& progress, const LayOut& lay, float under) {
    if (look) paintIntoTexture(source, true);
    const int size = look ? std::clamp(std::max({source.texture->width, source.texture->height, lookSize(source.vertexCount())}), 1024, kMaxLookSize) : 2048;
    AutoUvResult uv;
    std::string why;
    const auto laying = [&](float f) { return !progress || progress(0.43f * std::clamp(f, 0.0f, 1.0f)); };
    if (lay && lay(out, size, why, laying)) uv = {};
    else if (computeAutoUv(out.positions, out.triangles, size, uv, why, laying, autoUvQuadMates(out), kUvSeconds)) out.uvs = std::move(uv.uvs);
    else if (!laying(1.0f)) return error = "Cancelled", false;
    else boxUv(out, size, out.uvs);
    if (look && !transferTextureFromSurface(source, out, error, nullptr, true, size, under)) return false;
    if (look) fillBetweenIslands(out);
    out.clearColors();
    return true;
}

} // namespace sf
