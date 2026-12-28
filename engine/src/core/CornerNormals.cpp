// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/CornerNormals.h"

#include <algorithm>
#include <bit>

namespace sf {

namespace {

constexpr float kSameSurface = 0.77f; // (cosine of 40 degrees) a patch meets the surface around it without an edge

uint64_t mixed(uint64_t x) {
    x ^= x >> 30, x *= 0xbf58476d1ce4e5b9ull;
    x ^= x >> 27, x *= 0x94d049bb133111ebull;
    return x ^ (x >> 31);
}

uint64_t keyOf(const glm::vec3& p) {
    uint64_t key = 0x9e3779b97f4a7c15ull;
    for (int i = 0; i < 3; ++i) key = mixed(key ^ std::bit_cast<uint32_t>(p[i] + 0.0f)) + 0x9e3779b97f4a7c15ull; // (+ 0: -0 is 0)
    return key;
}

glm::vec3 unit(const glm::vec3& v, const glm::vec3& otherwise) {
    const float length = glm::length(v);
    return length > 1e-12f ? v / length : otherwise;
}

} // namespace

void CornerNormals::add(const glm::vec3 (&corners)[3], const glm::vec3 (&normals)[3]) {
    Known k{};
    for (int i = 0; i < 3; ++i) k.corner[i] = keyOf(corners[i]), k.key += k.corner[i], k.normal[i] = normals[i];
    known_.push_back(k);
}

void CornerNormals::addRead(const Mesh& read, const std::vector<glm::vec3>& normals, const std::vector<uint32_t>& movedTo, const Mesh& welded) {
    if (normals.size() != read.triangleCount() * 3 || movedTo.size() != read.positions.size()) return;
    known_.reserve(known_.size() + read.triangleCount());
    for (size_t t = 0; t < read.triangleCount(); ++t) {
        const glm::uvec3& v = read.triangles[t];
        const glm::vec3 at[3] = {welded.positions[movedTo[v.x]], welded.positions[movedTo[v.y]], welded.positions[movedTo[v.z]]};
        const glm::vec3 flat = glm::cross(at[1] - at[0], at[2] - at[0]);
        const glm::vec3 n[3] = {unit(normals[t * 3], flat), unit(normals[t * 3 + 1], flat), unit(normals[t * 3 + 2], flat)};
        add(at, n);
    }
}

std::vector<glm::vec3> CornerNormals::onto(const Mesh& mesh) const {
    std::vector<uint32_t> order(known_.size());
    for (uint32_t i = 0; i < order.size(); ++i) order[i] = i;
    std::sort(order.begin(), order.end(), [&](uint32_t a, uint32_t b) { return known_[a].key != known_[b].key ? known_[a].key < known_[b].key : a < b; });
    std::vector<uint64_t> point(mesh.positions.size());
    for (size_t v = 0; v < point.size(); ++v) point[v] = keyOf(mesh.positions[v]);

    const size_t nt = mesh.triangleCount();
    std::vector<glm::vec3> out(nt * 3), face(nt);
    std::vector<uint8_t> found(nt, 0);
    std::vector<glm::vec3> there(point.size(), glm::vec3(0.0f)), fresh(point.size(), glm::vec3(0.0f)); // per point: of the file, of what is new
    for (size_t t = 0; t < nt; ++t) {
        const glm::uvec3& v = mesh.triangles[t];
        face[t] = glm::cross(mesh.positions[v.y] - mesh.positions[v.x], mesh.positions[v.z] - mesh.positions[v.x]);
        const uint64_t key = point[v.x] + point[v.y] + point[v.z];
        float best = 0.0f;
        for (auto it = std::lower_bound(order.begin(), order.end(), key, [&](uint32_t i, uint64_t k) { return known_[i].key < k; });
             it != order.end() && known_[*it].key == key; ++it) {
            const Known& k = known_[*it];
            glm::vec3 n[3];
            int fits = 0;
            for (int c = 0; c < 3; ++c)
                for (int j = 0; j < 3; ++j)
                    if (k.corner[j] == point[v[c]]) {
                        n[c] = k.normal[j], ++fits;
                        break;
                    }
            if (fits != 3) continue;
            // (two sheets back to back are the same corners twice: the one that faces this way. Turned since: so are they)
            const float facing = glm::dot(unit(n[0] + n[1] + n[2], face[t]), unit(face[t], glm::vec3(0.0f)));
            if (found[t] && facing <= best) continue;
            best = facing, found[t] = 1;
            for (int c = 0; c < 3; ++c) out[t * 3 + size_t(c)] = unit(facing < 0.0f ? -n[c] : n[c], unit(face[t], glm::vec3(0, 0, 1)));
        }
        for (int c = 0; c < 3; ++c) (found[t] ? there : fresh)[v[c]] += found[t] ? out[t * 3 + size_t(c)] : face[t];
    }
    for (size_t t = 0; t < nt; ++t) {
        if (found[t]) continue;
        for (int c = 0; c < 3; ++c) {
            const uint32_t v = mesh.triangles[t][c];
            const glm::vec3 own = unit(fresh[v], glm::vec3(0, 0, 1)), around = unit(there[v], own);
            out[t * 3 + size_t(c)] = glm::dot(own, around) > kSameSurface ? around : own;
        }
    }
    return out;
}

} // namespace sf
