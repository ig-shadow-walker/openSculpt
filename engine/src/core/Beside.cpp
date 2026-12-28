// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/Beside.h"

#include "core/Document.h"
#include "core/Parts.h"
#include "core/Undo.h"

#include <glm/gtc/matrix_transform.hpp>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <limits>

namespace sf {

namespace {
constexpr float kGap = 0.2f; // between the two, of the copy's own width
constexpr float kSquare = 0.27f; // (15 degrees) nearer to an axis than this, it is along the axis

// The way to the side, along the floor: the two stand on one, and as they are looked at neither is in front of the other.
glm::vec3 sideways(glm::vec3 towards) {
    towards.y = 0.0f;
    if (std::fabs(towards.x) < kSquare * std::fabs(towards.z)) towards.x = 0.0f;
    else if (std::fabs(towards.z) < kSquare * std::fabs(towards.x)) towards.z = 0.0f;
    const float length = glm::length(towards);
    return length > 1e-6f ? towards / length : glm::vec3(1.0f, 0.0f, 0.0f);
}

// How far something reaches along a direction, by its points: the corners of its box reach further than it does.
struct Reach {
    float min = std::numeric_limits<float>::max(), max = std::numeric_limits<float>::lowest();
    bool valid() const { return min <= max; }
    void add(float at) { min = std::min(min, at), max = std::max(max, at); }
};
}

int standBeside(Document& doc, Mesh made, const std::vector<uint32_t>& originals, const glm::vec3& towards, const std::string& word, uint32_t earlier) {
    UndoBatchScope step(true);
    const glm::vec3 side = sideways(towards);
    Reach copy, shown; // (`shown` without the one that goes)
    for (const glm::vec3& p : made.positions) copy.add(glm::dot(p, side));
    for (int i = 0; i < doc.partCount(); ++i) {
        const Part& p = doc.parts[size_t(i)];
        if (p.id == earlier || (!p.visible && std::find(originals.begin(), originals.end(), p.id) == originals.end())) continue;
        if (p.array.active()) { // (its copies are not in its mesh)
            const AABB b = doc.partBounds(i);
            if (b.valid())
                for (int c = 0; c < 4; ++c) shown.add(glm::dot(glm::vec3(c & 1 ? b.max.x : b.min.x, 0.0f, c & 2 ? b.max.z : b.min.z), side));
            continue;
        }
        const glm::vec3 across(glm::transpose(glm::mat3(p.transform)) * side);
        const float at = glm::dot(glm::vec3(p.transform[3]), side);
        for (const glm::vec3& v : doc.partMesh(i).positions) shown.add(glm::dot(v, across) + at);
    }
    std::string name = word;
    int litsphere = -2;
    PartGlass glass;
    Shading shading = Shading::Default;
    if (originals.size() == 1)
        if (const int i = doc.partIndex(originals.front()); i >= 0) {
            const Part& p = doc.parts[size_t(i)];
            name = p.name + " " + word;
            name[p.name.size() + 1] = char(std::tolower(static_cast<unsigned char>(word[0])));
            litsphere = p.litsphere, glass = p.glass, shading = p.shading;
        }
    glm::vec3 move(0.0f);
    if (copy.valid() && shown.valid()) {
        const float gap = kGap * std::max(copy.max - copy.min, 0.25f * glm::length(made.bounds().extent()));
        move = side * (shown.max + gap - copy.min);
    }
    if (const int old = doc.partIndex(earlier); earlier && old >= 0) doc.removePartUndoable(old, word);
    const uint32_t was = doc.activePartInfo().id;
    const int i = doc.addPart(std::move(made), doc.uniquePartName(name));
    Part& p = doc.parts[size_t(i)];
    p.transform = glm::translate(glm::mat4(1.0f), move);
    if (originals.size() == 1) p.glass = glass, p.shading = shading;
    if (litsphere != -2) p.litsphere = litsphere;
    doc.recordPartAdded(i, was, word);
    return i;
}

bool keepCopy(Document& doc, uint32_t copy, const std::vector<uint32_t>& originals, const std::string& label) {
    int from = doc.partIndex(copy);
    std::vector<uint32_t> there;
    for (const uint32_t id : originals)
        if (id != copy && doc.partIndex(id) >= 0) there.push_back(id);
    if (from < 0 || there.empty()) return false;
    UndoBatchScope step(true);
    const Part& only = doc.parts[size_t(doc.partIndex(there.front()))];
    // (An array's copies are in the rebuilt surface already, and a mirror copy's mesh is its other half's too.)
    if (originals.size() == 1 && !only.array.active() && !only.mirrorOf) {
        const glm::mat4 toOriginal = glm::inverse(only.transform);
        Mesh m = placedMesh(doc.partMesh(from), toOriginal);
        doc.selectPart(doc.partIndex(there.front()));
        doc.replaceMeshUndoable(std::move(m), label);
        doc.removePartUndoable(doc.partIndex(copy), label);
        return true;
    }
    doc.selectPart(from);
    for (const uint32_t id : there) doc.removePartUndoable(doc.partIndex(id), label);
    doc.setPartTransform(doc.partIndex(copy), glm::mat4(1.0f), label);
    return true;
}

bool keepOriginals(Document& doc, uint32_t copy, const std::string& label) {
    UndoBatchScope step(true);
    return doc.removePartUndoable(doc.partIndex(copy), label);
}

} // namespace sf
