// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/Watertight.h"

#include "core/Cut.h"
#include "core/Decimate.h"
#include "core/ExtractMirror.h"
#include "core/MeshCheck.h"
#include "core/Parallel.h"
#include "core/Parts.h"
#include "core/Retopologize.h"
#include "core/Solidify.h"
#include "core/SurfaceQuery.h"
#include "core/Texture.h"
#include "core/Unwrap.h"
#include "core/UvInternal.h"
#include "core/Voxel.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <set>
#include <unordered_map>

namespace sf {

namespace {

// How thick a wall has to be not to go missing from a solid, in the steps that is built in: 1.2 is enough for a board at a slant.
constexpr float kThinnest = 1.6f;

bool hasCornerUvs(const Mesh& m) { return m.triangleCount() > 0 && m.uvs.size() == m.triangleCount() * 3; }

float longestSide(const Mesh& m) {
    const AABB box = m.bounds();
    if (!box.valid()) return 0.0f;
    const glm::vec3 e = box.extent();
    return std::max({e.x, e.y, e.z});
}

// Per triangle, which piece it belongs to; a piece is what holds together by its edges.
struct Pieces {
    std::vector<uint32_t> of; // per triangle
    uint32_t count = 0;
};

// The triangles at each edge, as (edge, corner) in the edge's order.
std::vector<std::pair<uint64_t, uint32_t>> edgeCorners(const Mesh& m) {
    std::vector<std::pair<uint64_t, uint32_t>> edges;
    edges.reserve(m.triangleCount() * 3);
    for (uint32_t t = 0; t < m.triangleCount(); ++t)
        for (uint32_t k = 0; k < 3; ++k) {
            const uint32_t a = m.triangles[t][int(k)], b = m.triangles[t][int((k + 1) % 3)];
            edges.push_back({(uint64_t(std::min(a, b)) << 32) | std::max(a, b), t * 3 + k});
        }
    std::sort(edges.begin(), edges.end());
    return edges;
}

// The mesh as clean sheets, each of which can get a wall: every edge of three or more triangles is let go of, with `wound`
// also those whose two triangles are wound against each other (a twisted sheet can't be wound one way: it is cut where it
// turns over), and a point that only holds two sheets together by its tip is taken apart. Returns the pieces that makes.
Pieces takeApart(Mesh& m, bool wound) {
    const uint32_t nt = uint32_t(m.triangleCount());
    const auto edges = edgeCorners(m);
    const auto next = [](uint32_t c) { return c % 3 == 2 ? c - 2 : c + 1; };
    const auto point = [&](uint32_t c) { return m.triangles[c / 3][int(c % 3)]; };
    std::vector<uint8_t> alone(nt, 0); // joined to nothing
    std::vector<uint32_t> label;
    uint32_t points = 0;
    Pieces pieces;
    for (bool again = true; again;) {
        again = false;
        uvdetail::DisjointSets corners(size_t(nt) * 3), together(nt);
        const auto holds = [&](size_t i, size_t j) {
            if (j - i != 2) return false;
            const uint32_t c = edges[i].second, d = edges[i + 1].second;
            return !alone[c / 3] && !alone[d / 3] && !(wound && point(c) == point(d));
        };
        const auto eachEdge = [&](const auto& visit) {
            for (size_t i = 0, j = 0; i < edges.size(); i = j) {
                for (j = i; j < edges.size() && edges[j].first == edges[i].first;) ++j;
                visit(i, j);
            }
        };
        eachEdge([&](size_t i, size_t j) {
            if (!holds(i, j)) return;
            const uint32_t c = edges[i].second, d = edges[i + 1].second;
            const bool same = point(c) == point(d);
            corners.unite(c, same ? d : next(d));
            corners.unite(next(c), same ? next(d) : d);
            together.unite(c / 3, d / 3);
        });
        points = corners.labels(label);
        // An edge let go of in the middle of a sheet can still have both its points in common: then a triangle goes.
        eachEdge([&](size_t i, size_t j) {
            if (j - i < 2 || holds(i, j)) return;
            for (size_t a = i; a < j; ++a)
                for (size_t b = a + 1; b < j; ++b) {
                    const uint32_t c = edges[a].second, d = edges[b].second;
                    if (alone[c / 3] || alone[d / 3]) continue;
                    const uint32_t p = label[c], q = label[next(c)], r = label[d], s = label[next(d)];
                    if ((p == r && q == s) || (p == s && q == r)) alone[d / 3] = 1, again = true;
                }
        });
        pieces.count = together.labels(pieces.of);
    }
    std::vector<glm::vec3> positions(points);
    for (uint32_t c = 0; c < nt * 3; ++c) positions[label[c]] = m.positions[point(c)];
    for (uint32_t c = 0; c < nt * 3; ++c) m.triangles[c / 3][int(c % 3)] = label[c];
    m.positions = std::move(positions);
    m.normals.clear(), m.colors.clear(), m.mask.clear();
    m.rebuildTopology();
    m.recomputeAllNormals();
    return pieces;
}

// The triangles `take` says yes to, as a mesh of their own (corner UVs, groups and quads kept, points nobody uses left out).
Mesh taken(const Mesh& m, const std::vector<uint8_t>& take) {
    Mesh out;
    std::vector<uint32_t> newPoint(m.positions.size(), ~0u), newTriangle(m.triangleCount(), Mesh::kNoQuad);
    const bool uvs = hasCornerUvs(m), groups = m.facegroups.size() == m.triangleCount();
    for (uint32_t t = 0; t < m.triangleCount(); ++t) {
        if (!take[t]) continue;
        glm::uvec3 tri = m.triangles[t];
        for (int k = 0; k < 3; ++k) {
            uint32_t& at = newPoint[tri[k]];
            if (at == ~0u) at = uint32_t(out.positions.size()), out.positions.push_back(m.positions[tri[k]]);
            tri[k] = at;
        }
        newTriangle[t] = uint32_t(out.triangles.size());
        out.triangles.push_back(tri);
        if (uvs) out.uvs.insert(out.uvs.end(), m.uvs.begin() + std::ptrdiff_t(t) * 3, m.uvs.begin() + std::ptrdiff_t(t) * 3 + 3);
        if (groups) out.facegroups.push_back(m.facegroups[t]);
    }
    if (m.hasQuads()) remapQuads(m, newTriangle, out);
    out.texture = m.texture;
    out.rebuildTopology();
    out.recomputeAllNormals();
    return out;
}

// A wall for what is still open. Its rim shows the colour of the edge it runs along.
bool wallSheets(Mesh& m, float wall, size_t& sheets) {
    const auto open = boundaryEdges(m.triangles);
    // Which pieces, held together by their points, are not closed: an open edge, or an edge of three.
    uvdetail::DisjointSets joined(m.vertexCount());
    for (const glm::uvec3& t : m.triangles) joined.unite(t.x, t.y), joined.unite(t.y, t.z);
    std::vector<uint8_t> wrong(m.vertexCount(), 0), take(m.triangleCount(), 0), keep(m.triangleCount(), 1);
    for (const auto& [a, b] : open) wrong[joined.find(a)] = 1;
    const auto edges = edgeCorners(m);
    for (size_t i = 0; i + 2 < edges.size(); ++i)
        if (edges[i].first == edges[i + 2].first) wrong[joined.find(uint32_t(edges[i].first >> 32))] = 1;
    bool any = false;
    for (uint32_t t = 0; t < m.triangleCount(); ++t)
        if (wrong[joined.find(m.triangles[t].x)]) take[t] = 1, keep[t] = 0, any = true;
    if (!any) return true;

    Mesh loose = taken(m, take);
    takeApart(loose, false);
    orientWinding(loose);
    const Pieces pieces = takeApart(loose, true);
    std::vector<uint8_t> bare(pieces.count, 0);
    {
        std::vector<uint32_t> at(loose.vertexCount());
        for (uint32_t t = 0; t < loose.triangleCount(); ++t)
            for (int k = 0; k < 3; ++k) at[loose.triangles[t][k]] = pieces.of[t]; // (a point is of one piece now)
        for (const auto& [a, b] : boundaryEdges(loose.triangles)) bare[at[a]] = 1;
    }
    std::vector<uint8_t> sheet(loose.triangleCount()), whole(loose.triangleCount());
    for (uint32_t t = 0; t < loose.triangleCount(); ++t) sheet[t] = bare[pieces.of[t]], whole[t] = !sheet[t];
    sheets = size_t(std::count(bare.begin(), bare.end(), uint8_t(1)));
    std::vector<Mesh> parts;
    parts.push_back(taken(m, keep));
    parts.push_back(taken(loose, whole));
    if (sheets) {
        const Mesh open1 = taken(loose, sheet);
        SolidifyOptions o;
        o.thickness = wall / std::max(longestSide(open1), 1e-12f);
        std::string error;
        Mesh walled = solidifyMesh(open1, o, error);
        if (walled.triangleCount() == 0) return false;
        if (hasCornerUvs(walled)) {
            const uint32_t nv = uint32_t(open1.vertexCount());
            std::vector<glm::vec2> at(nv, glm::vec2(0.0f));
            for (size_t c = 0; c < open1.uvs.size(); ++c) at[open1.triangles[c / 3][int(c % 3)]] = open1.uvs[c];
            for (size_t c = open1.triangleCount() * 6; c < walled.uvs.size(); ++c) walled.uvs[c] = at[walled.triangles[c / 3][int(c % 3)] % nv];
        }
        parts.push_back(std::move(walled));
    }
    std::erase_if(parts, [](const Mesh& p) { return p.triangleCount() == 0; });
    std::vector<const Mesh*> list;
    for (const Mesh& p : parts) list.push_back(&p);
    const std::shared_ptr<PaintTexture> texture = m.texture;
    const bool uvs = hasCornerUvs(m);
    Mesh merged = mergeMeshes(list);
    if (uvs && merged.uvs.size() != merged.triangleCount() * 3) return false;
    m = std::move(merged);
    m.texture = texture;
    m.rebuildTopology();
    m.recomputeAllNormals();
    return true;
}

// The caps (their face group is not 0) in one colour each: that of the point on their rim that is nearest to the rim's
// average. And in quads, on a model of quads.
void finishCaps(Mesh& m, bool quads) {
    const size_t nt = m.triangleCount();
    if (m.facegroups.size() != nt) return;
    std::vector<uint8_t> cap(nt);
    bool any = false;
    for (size_t t = 0; t < nt; ++t) any |= (cap[t] = m.facegroups[t] != 0) != 0;
    if (!any) return;
    if (hasTexture(m)) {
        const PaintTexture& look = *m.texture;
        const auto colour = [&](const glm::vec2& uv) {
            const int x = std::clamp(int(uv.x * float(look.width)), 0, look.width - 1), y = std::clamp(int(uv.y * float(look.height)), 0, look.height - 1);
            const uint8_t* p = look.pixels.data() + (size_t(y) * size_t(look.width) + size_t(x)) * 4;
            return glm::vec3(p[0], p[1], p[2]);
        };
        uvdetail::DisjointSets joined(m.vertexCount());
        std::vector<uint8_t> onCap(m.vertexCount(), 0);
        for (size_t t = 0; t < nt; ++t)
            if (cap[t]) {
                const glm::uvec3& v = m.triangles[t];
                joined.unite(v.x, v.y), joined.unite(v.y, v.z);
                onCap[v.x] = onCap[v.y] = onCap[v.z] = 1;
            }
        struct Rim {
            glm::vec3 sum{0.0f};
            float count = 0.0f, nearest = std::numeric_limits<float>::max();
            glm::vec2 uv{0.0f};
        };
        std::unordered_map<uint32_t, Rim> rims;
        for (int pass = 0; pass < 2; ++pass)
            for (size_t c = 0; c < nt * 3; ++c) {
                const uint32_t v = m.triangles[c / 3][int(c % 3)];
                if (cap[c / 3] || !onCap[v]) continue;
                Rim& rim = rims[joined.find(v)];
                const glm::vec3 here = colour(m.uvs[c]);
                if (pass == 0) rim.sum += here, rim.count += 1.0f;
                else if (const float off = glm::distance(here, rim.sum / rim.count); off < rim.nearest) rim.nearest = off, rim.uv = m.uvs[c];
            }
        for (size_t t = 0; t < nt; ++t)
            if (cap[t]) m.uvs[t * 3] = m.uvs[t * 3 + 1] = m.uvs[t * 3 + 2] = rims[joined.find(m.triangles[t].x)].uv;
    }
    if (!quads) return;
    Mesh caps;
    std::vector<uint32_t> from;
    caps.positions = m.positions;
    for (uint32_t t = 0; t < nt; ++t)
        if (cap[t] && m.quadPartnerAt(t) == Mesh::kNoQuad) caps.triangles.push_back(m.triangles[t]), from.push_back(t);
    pairIntoQuads(caps);
    for (uint32_t t = 0; t < caps.triangleCount(); ++t)
        if (const uint32_t u = caps.quadPartnerAt(t); u != Mesh::kNoQuad && u > t) m.pairQuad(from[t], from[u]);
}

using Point = std::array<float, 3>;
Point pointAt(const Mesh& m, uint32_t v) { return {m.positions[v].x, m.positions[v].y, m.positions[v].z}; }

// Per point: 1 on a cap's rim, 2 inside a cap, 0 elsewhere.
std::vector<uint8_t> capPoints(const Mesh& m) {
    std::vector<uint8_t> at(m.vertexCount(), 0);
    for (size_t t = 0; t < m.triangleCount(); ++t)
        if (m.facegroups[t]) for (int k = 0; k < 3; ++k) at[m.triangles[t][k]] = 2;
    for (size_t t = 0; t < m.triangleCount(); ++t)
        if (!m.facegroups[t]) for (int k = 0; k < 3; ++k) at[m.triangles[t][k]] = std::min<uint8_t>(at[m.triangles[t][k]], 1);
    return at;
}

struct Rims {
    std::set<Point> flown; // the cap left its opening: it goes on as the surface around it does, and around a ragged edge that can lead anywhere
    std::set<Point> lying; // it lies on the surface it was to close: the back of a sheet, with nothing between the two
};

// The rims whose caps are of no use as they are. `near`: what is too close to have anything between.
Rims badCaps(const Mesh& m, float near) {
    const std::vector<uint8_t> on = capPoints(m);
    uvdetail::DisjointSets joined(m.vertexCount()), whole(m.vertexCount()); // the caps, and the pieces of the model
    Mesh rest;
    rest.positions = m.positions;
    std::vector<uint32_t> inRest; // (its triangles in `m`)
    for (size_t t = 0; t < m.triangleCount(); ++t) {
        whole.unite(m.triangles[t].x, m.triangles[t].y), whole.unite(m.triangles[t].y, m.triangles[t].z);
        if (m.facegroups[t]) joined.unite(m.triangles[t].x, m.triangles[t].y), joined.unite(m.triangles[t].y, m.triangles[t].z);
        else rest.triangles.push_back(m.triangles[t]), inRest.push_back(uint32_t(t));
    }
    std::set<uint32_t> flown, lying;
    std::unordered_map<uint32_t, AABB> rims;
    for (uint32_t v = 0; v < m.vertexCount(); ++v)
        if (on[v] == 1) rims[joined.find(v)].expand(m.positions[v]);
    for (uint32_t v = 0; v < m.vertexCount(); ++v) {
        if (on[v] != 2) continue;
        const AABB& rim = rims[joined.find(v)];
        const glm::vec3 e = rim.valid() ? rim.extent() : glm::vec3(0.0f);
        const glm::vec3 room(0.35f * std::max({e.x, e.y, e.z}));
        if (!rim.valid() || glm::any(glm::lessThan(m.positions[v], rim.min - room)) || glm::any(glm::greaterThan(m.positions[v], rim.max + room)))
            flown.insert(joined.find(v));
    }
    if (rest.triangles.size() < m.triangleCount() && !rest.triangles.empty()) {
        TriangleBVH surface;
        surface.build(rest);
        const auto areaOf = [&](size_t t) {
            const glm::vec3 a = m.positions[m.triangles[t].x], b = m.positions[m.triangles[t].y], c = m.positions[m.triangles[t].z];
            return double(glm::length(glm::cross(b - a, c - a)));
        };
        std::unordered_map<uint32_t, double> own, doubled; // per piece: its surface, and how much of that a cap lies on
        std::unordered_map<uint32_t, uint32_t> pieceOf;    // per cap
        for (const uint32_t t : inRest) own[whole.find(m.triangles[t].x)] += areaOf(t);
        for (size_t t = 0; t < m.triangleCount(); ++t) {
            if (!m.facegroups[t]) continue;
            const glm::uvec3 v = m.triangles[t];
            const uint32_t piece = whole.find(v.x);
            pieceOf[joined.find(v.x)] = piece;
            SurfaceHit hit;
            if (!surface.closestPoint((m.positions[v.x] + m.positions[v.y] + m.positions[v.z]) / 3.0f, near, hit)) continue;
            // (over the surface, not beside it: a cap in the hole of a flat wall is nearest to the hole's rim)
            const glm::uvec3 u = rest.triangles[hit.prim];
            bool over = std::min({hit.bary.x, hit.bary.y, hit.bary.z}) > 1e-3f;
            for (int k = 0; k < 3; ++k) over |= hit.bary[k] > 1e-3f && on[u[k]] != 1;
            if (over) doubled[piece] += areaOf(t);
        }
        // A slit in a body may close flat. A piece that would be little else but its own two sides may not.
        for (const auto& [cap, piece] : pieceOf)
            if (doubled[piece] > 0.4 * own[piece]) lying.insert(cap);
    }
    Rims out;
    for (uint32_t v = 0; v < m.vertexCount() && !(flown.empty() && lying.empty()); ++v) {
        if (on[v] != 1) continue;
        const uint32_t cap = joined.find(v);
        if (lying.count(cap)) out.lying.insert(pointAt(m, v));
        else if (flown.count(cap)) out.flown.insert(pointAt(m, v));
    }
    return out;
}

// Closes what can be capped.
void capHoles(Mesh& m, float near) {
    HoleFixOptions caps;
    caps.splitNonManifold = caps.dropStray = true;
    HoleFixStats stats;
    Mesh curved;
    if (!fixHoles(m, curved, stats, caps)) return;
    if (curved.facegroups.size() != curved.triangleCount()) return void(m = std::move(curved)); // (sewn: nothing to cap)
    const Rims bad = badCaps(curved, near);
    if (bad.flown.empty() && bad.lying.empty()) return void(m = std::move(curved));
    const auto of = [](const std::set<Point>& rims, const Mesh& mesh, const std::vector<uint32_t>& loop) {
        size_t n = 0;
        for (uint32_t v : loop) n += rims.count(pointAt(mesh, v));
        return n * 2 > loop.size();
    };
    curved = Mesh();
    caps.only = [&](const Mesh& mesh, const std::vector<uint32_t>& loop) { return !of(bad.flown, mesh, loop) && !of(bad.lying, mesh, loop); };
    if (fixHoles(m, curved, stats, caps)) m = std::move(curved);
    if (bad.flown.empty()) return;
    Mesh flat;
    caps.only = [&](const Mesh& mesh, const std::vector<uint32_t>& loop) { return !of(bad.lying, mesh, loop); };
    caps.refine = false; // (as few triangles as it takes, between the points of the rim)
    if (fixHoles(m, flat, stats, caps)) m = std::move(flat);
}

// A cap is as fine as its rim all over. The inside of one says nothing that a few triangles don't.
void thinCaps(Mesh& m) {
    const std::vector<uint8_t> on = capPoints(m);
    const size_t rim = size_t(std::count(on.begin(), on.end(), uint8_t(1))), inside = size_t(std::count(on.begin(), on.end(), uint8_t(2)));
    if (inside < 64 || inside < rim) return;
    m.mask.assign(m.vertexCount(), 1.0f);
    for (uint32_t v = 0; v < m.vertexCount(); ++v)
        if (on[v] == 2) m.mask[v] = 0.0f;
    const size_t open = boundaryEdges(m.triangles).size();
    Mesh fewer = decimate(m, m.triangleCount() - 2 * (inside - rim), true); // (a point less is two triangles less)
    m.mask.clear();
    fewer.mask.clear();
    if (fewer.triangleCount() == 0 || boundaryEdges(fewer.triangles).size() != open || fewer.facegroups.size() != fewer.triangleCount()) return;
    if (hasCornerUvs(m) && !hasCornerUvs(fewer)) return;
    fewer.texture = m.texture;
    m = std::move(fewer);
}

bool keepSurface(Mesh& m, float wall, WatertightReport& report) {
    const bool quads = m.hasQuads();
    m.facegroups.assign(m.triangleCount(), 0);
    Mesh better;
    MeshReport fixed;
    if (fixMeshAll(m, better, fixed)) m = std::move(better);
    capHoles(m, 0.5f * wall);
    if (m.facegroups.size() != m.triangleCount()) m.facegroups.assign(m.triangleCount(), 0);
    if (!quads) thinCaps(m);
    finishCaps(m, quads);
    if (!isWatertight(m)) {
        if (!wallSheets(m, wall, report.sheets)) return false;
        if (!quads) m.clearQuads();
    }
    orientWinding(m); // (what is closed now can be told to face outward)
    return isWatertight(m);
}

// Whether one of `ways` directions, spread over the side `up` points to, leads from `p` out of the model.
bool sees(const TriangleBVH& bvh, const glm::vec3& p, const glm::vec3& up, int ways, float away) {
    const glm::vec3 side = glm::normalize(glm::cross(up, std::abs(up.x) < 0.7f ? glm::vec3(1, 0, 0) : glm::vec3(0, 1, 0))), across = glm::cross(up, side);
    for (int k = 0; k < ways; ++k) {
        const float rise = 1.0f - 0.92f * float(k) / float(ways), flat = std::sqrt(1.0f - rise * rise), turn = 2.399963f * float(k);
        SurfaceHit hit;
        if (!bvh.raycast(p, rise * up + flat * (std::cos(turn) * side + std::sin(turn) * across), away, hit)) return true;
    }
    return false;
}

// Pushes both sides of what is thinner than `least`, with open air on both of them, apart until it is that thick: a closed coat,
// thinner than the steps a solid is built in, falls between them and is gone from it. What is thick enough doesn't move; nor does
// a wall around a hollow, which the solid fills (a cheek); and nothing moves through what is in front of it.
void thickenThin(Mesh& m, float least) {
    m.rebuildTopology();
    m.recomputeAllNormals();
    TriangleBVH bvh;
    bvh.build(m);
    const float away = 4.0f * longestSide(m), off = 1e-3f * least;
    std::vector<float> push(m.vertexCount(), 0.0f);
    parallelFor(m.vertexCount(), [&](size_t b, size_t e) {
        for (size_t v = b; v < e; ++v) {
            const glm::vec3 up = m.normals[v];
            if (!(glm::dot(up, up) > 0.5f)) continue;
            // (the other side faces the way the ray goes; the triangles around the point itself face back)
            const FacingFilter through{-up, 0.2f};
            SurfaceHit hit;
            if (!bvh.raycast(m.positions[v], -up, least, hit, &through)) continue;
            if (!sees(bvh, hit.position - up * off, -up, 32, away) || !sees(bvh, m.positions[v] + up * off, up, 32, away)) continue;
            push[v] = 0.5f * (least - hit.distance);
        }
    }, 500);
    // Between what moved and what didn't, a slope instead of a step.
    for (int round = 0; round < 2; ++round) {
        std::vector<float> sum(push.size(), 0.0f), count(push.size(), 0.0f);
        for (const glm::uvec3& t : m.triangles)
            for (int c = 0; c < 3; ++c)
                sum[t[c]] += push[t[(c + 1) % 3]] + push[t[(c + 2) % 3]], count[t[c]] += 2.0f;
        for (size_t v = 0; v < push.size(); ++v)
            if (count[v] > 0.0f) push[v] = std::max(push[v], sum[v] / count[v]);
    }
    for (uint32_t v = 0; v < m.vertexCount(); ++v) {
        if (!(push[v] > 0.0f)) continue;
        const glm::vec3 up = m.normals[v];
        for (const glm::vec3& facing : {up, -up}) { // (its own triangles, edge on to the ray, are no wall)
            const FacingFilter wall{facing, 0.2f};
            if (SurfaceHit hit; bvh.raycast(m.positions[v] + up * off, up, push[v] / 0.45f, hit, &wall)) push[v] = std::min(push[v], 0.45f * hit.distance);
        }
    }
    for (size_t v = 0; v < push.size(); ++v) m.positions[v] += m.normals[v] * push[v];
    m.recomputeAllNormals();
}

// What of `m` can be seen from outside: a solid has no use for the rest (a body under its clothes, the inside of a mouth).
Mesh seen(const Mesh& m) {
    TriangleBVH bvh;
    bvh.build(m);
    const float away = 4.0f * longestSide(m), off = 1e-4f * longestSide(m);
    std::vector<uint8_t> take(m.triangleCount(), 0);
    parallelFor(m.triangleCount(), [&](size_t b, size_t e) {
        for (size_t t = b; t < e; ++t) {
            const glm::uvec3& at = m.triangles[t];
            const glm::vec3 &p = m.positions[at.x], &q = m.positions[at.y], &r = m.positions[at.z];
            const glm::vec3 n = glm::cross(q - p, r - p), middle = (p + q + r) / 3.0f;
            const float area = glm::length(n);
            if (!(area > 0.0f)) continue;
            for (const glm::vec3& spot : {middle, glm::mix(p, middle, 0.1f), glm::mix(q, middle, 0.1f), glm::mix(r, middle, 0.1f)})
                if (!take[t]) take[t] = sees(bvh, spot + n / area * off, n / area, 10, away);
        }
    }, 500);
    return taken(m, take);
}

} // namespace

bool makeWatertight(Mesh source, const WatertightOptions& options, Mesh& out, WatertightReport& report, std::string& error,
                    const std::function<bool(float)>& progress) {
    report = {};
    const auto at = [&](float from, float to) {
        return [&progress, from, to](float f) { return !progress || progress(from + (to - from) * std::clamp(f, 0.0f, 1.0f)); };
    };
    const auto cancelled = [&](float f) { return at(0, 1)(f) ? false : (error = "Cancelled", true); };
    if (source.triangleCount() == 0) return error = "The model is empty", false;
    if (cancelled(0.02f)) return false;
    source.clearColors();
    source.mask.clear();
    if (!options.rebuild && isWatertight(source)) {
        report.already = true;
        out = std::move(source);
        return true;
    }
    report.holes = checkMesh(source).count[int(MeshIssue::Holes)];
    closeSeamsFirst(source);
    // (what is rebuilt has to be seen at that detail)
    const float wall = longestSide(source) * (options.rebuild ? std::max(options.wall, kThinnest / float(std::max(options.resolution, 64))) : options.wall);
    Mesh kept = source;
    const bool closed = keepSurface(kept, wall, report);
    if (cancelled(options.rebuild ? 0.15f : 0.9f)) return false;
    if (closed && !options.rebuild) {
        kept.facegroups.clear();
        out = std::move(kept);
        return !cancelled(1.0f);
    }

    report.rebuilt = true;
    report.sheets = 0;
    Mesh bare;
    bare.positions = kept.positions, bare.triangles = kept.triangles;
    // The colours come from the closed surface where there is one: it has some for what was open. Only from what can be seen of
    // it: the solid is not exact, and the teeth may be as near to it as the lips are.
    Mesh look = seen(closed ? kept : source);
    if (look.triangleCount() == 0) look = closed ? kept : source;
    look.facegroups.clear();
    for (int resolution = std::clamp(options.resolution, 64, 512); resolution >= 64; resolution = resolution * 3 / 4) {
        std::string why;
        const float step = longestSide(source) / float(resolution);
        Mesh thick = bare;
        thickenThin(thick, step * kThinnest);
        Mesh solid = voxelRemesh(thick, resolution, &why, at(0.15f, 0.4f)), better;
        if (cancelled(0.4f)) return false;
        if (solid.triangleCount() == 0) continue;
        MeshReport fixed;
        if (fixMeshAll(solid, better, fixed)) solid = std::move(better);
        if (!isWatertight(solid)) continue;
        if (solid.triangleCount() > options.polygons)
            if (Mesh fewer = decimate(solid, options.polygons); isWatertight(fewer)) solid = std::move(fewer);
        if (cancelled(0.45f)) return false;
        Mesh shape;
        shape.positions = std::move(solid.positions), shape.triangles = std::move(solid.triangles);
        shape.rebuildTopology();
        shape.recomputeAllNormals();
        const LayOut lay = [&](Mesh& mesh, int size, std::string& whyNot, const RetopologizeProgress& laying) {
            return layIslands(mesh, size, options.cutSeconds, options.joinSeconds, whyNot, laying);
        };
        report.lost = lostSurface(seen(source), shape, 2.0f * step);
        if (!layAndBake(look, shape, hasTexture(look), error, at(0.45f, 1.0f), lay, step * kThinnest)) return false;
        out = std::move(shape);
        return !cancelled(1.0f);
    }
    return error = "This model could not be made into one solid", false;
}

} // namespace sf
