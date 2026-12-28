// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/MergeParts.h"

#include "core/Document.h"
#include "core/ExportLooks.h"
#include "core/Parts.h"
#include "core/Texture.h"
#include "core/TextureAtlas.h"
#include "core/TextureTransfer.h"
#include "core/Undo.h"
#include "core/Unwrap.h"
#include "core/Uv.h"

#include <algorithm>
#include <cstring>
#include <set>

namespace sf {

namespace {

constexpr size_t kMostToCut = 200'000; // triangles: past this cutting takes a minute and more
constexpr float kCutSeconds = 40.0f, kJoinSeconds = 12.0f;
constexpr int kLeastSize = 1024, kBareSize = 2048; // (without a texture the islands are packed as for one of this size)

bool oneColour(const PaintTexture& t) {
    if (hasMaterialChannels(t)) return false;
    for (size_t p = 4; p < t.pixels.size(); p += 4)
        if (std::memcmp(&t.pixels[p], &t.pixels[0], 3) != 0) return false;
    return true;
}

// The side of a texture that holds what the pieces' own ones hold (islands cover about half of one: two of a size fit in one
// more of it), and is fine enough for as many points.
int sizeFor(const std::deque<Mesh>& pieces) {
    double texels = 0.0;
    size_t points = 0;
    std::set<const PaintTexture*> seen;
    for (const Mesh& m : pieces) {
        points += m.vertexCount();
        if (hasTexture(m) && seen.insert(m.texture.get()).second && !oneColour(*m.texture)) texels += double(m.texture->texelCount());
    }
    int size = std::max(kLeastSize, lookSize(points));
    while (size < kMaxLookSize && double(size) * double(size) < 0.5 * texels) size *= 2;
    return size;
}

} // namespace

std::string whyNotMerge(const Document& doc, const std::vector<MergeGroup>& groups) {
    if (groups.empty()) return "There is nothing to merge";
    std::set<uint32_t> taken;
    for (const MergeGroup& g : groups) {
        if (g.name.empty()) return "Every merged part needs a name";
        if (g.parts.empty()) return "There is nothing in " + g.name;
        size_t triangles = 0;
        const Part* first = nullptr;
        for (const uint32_t id : g.parts) {
            const int i = doc.partIndex(id);
            if (i < 0) return "One of the parts of " + g.name + " is gone";
            const Part& p = doc.parts[size_t(i)];
            if (!taken.insert(id).second) return p.name + " can only go into one part";
            if (!p.visible) return p.name + " is hidden. Show it first, or leave it out";
            if (p.boolean != PartBoolean::None) return p.name + " still cuts or joins the parts above it. Apply that first, or leave it out";
            if (!first) first = &p;
            else if (p.glass != first->glass) return (p.glass.active() ? p.name : first->name) + " is glass, which can't be merged with other materials. Leave it by itself";
            triangles += doc.partMesh(i).triangleCount();
        }
        if (!triangles) return "There is nothing in " + g.name;
    }
    return {};
}

std::deque<Mesh> mergeSource(const Document& doc, const MergeGroup& group) { return placedWithLooks(doc, group.parts); }

bool mergePieces(const std::deque<Mesh>& pieces, Mesh& out, std::string& error, const std::function<bool(float)>& progress, MergeReport* report) {
    const auto at = [&](float f) { return !progress || progress(f); };
    std::vector<const Mesh*> refs;
    bool look = false;
    for (const Mesh& m : pieces) refs.push_back(&m), look |= hasTexture(m);
    if (refs.empty()) return error = "There is nothing to merge", false;
    Mesh merged = mergeMeshes(refs);
    merged.texture.reset(), merged.uvs.clear(), merged.uvFlags.clear();
    const int size = look ? sizeFor(pieces) : kBareSize;
    bool boxed = merged.triangleCount() > kMostToCut;
    if (!boxed) {
        std::string why;
        const bool laid = layIslands(merged, size, kCutSeconds, kJoinSeconds, why, [&](float f) { return at(0.85f * f); });
        if (!laid && why == "Cancelled") return error = why, false;
        boxed = !laid;
    }
    if (boxed) {
        std::vector<glm::vec2> uvs;
        boxUv(merged, size, uvs);
        merged.uvs = std::move(uvs);
    }
    if (!at(0.85f)) return error = "Cancelled", false;
    if (look) {
        if (!layMergedTextures(refs, merged, size, error)) return false;
        fillBetweenIslands(merged);
        merged.paintToTexture = true;
        merged.clearColors();
    }
    merged.facesDirty = true;
    if (!at(1.0f)) return error = "Cancelled", false;
    if (report) *report = {merged.triangleCount(), size_t(buildUvTopology(merged).islandCount), look ? size : 0, boxed};
    out = std::move(merged);
    return true;
}

std::vector<uint32_t> putMerged(Document& doc, const std::vector<MergeGroup>& groups, std::vector<Mesh> made, const std::string& label) {
    if (made.size() != groups.size()) return {};
    for (const MergeGroup& g : groups)
        for (const uint32_t id : g.parts)
            if (doc.partIndex(id) < 0) return {};
    // Merged, undone, merged the other way: each time the Parts made before waited for a Redo that could not come any more,
    // with their textures, and after four times the memory was full.
    doc.forgetUndone();
    UndoBatchScope step(true);
    UndoTogetherScope together;
    std::vector<uint32_t> ids;
    for (size_t k = 0; k < groups.size(); ++k) {
        // What the Parts agree on stays; the material the model is looked at in is the largest one's.
        const std::vector<uint32_t>& from = groups[k].parts;
        const Part& first = doc.parts[size_t(doc.partIndex(from.front()))];
        const PartGlass glass = first.glass;
        Shading shading = first.shading;
        uint32_t folder = first.folder;
        int litsphere = first.litsphere, at = doc.partCount();
        size_t most = 0;
        for (const uint32_t id : from) {
            const int i = doc.partIndex(id);
            const Part& p = doc.parts[size_t(i)];
            if (p.shading != shading) shading = Shading::Default;
            if (p.folder != folder) folder = 0;
            if (const size_t n = doc.partMesh(i).triangleCount(); n > most) most = n, litsphere = p.litsphere;
            at = std::min(at, i);
        }
        const uint32_t was = doc.activePartInfo().id;
        const int i = doc.addPart(std::move(made[k]), groups[k].name, true, at);
        Part& p = doc.parts[size_t(i)];
        p.glass = glass, p.shading = shading, p.folder = folder, p.litsphere = litsphere;
        ids.push_back(p.id);
        doc.recordPartAdded(i, was, label);
        for (const uint32_t id : from) doc.removePartUndoable(doc.partIndex(id), label);
    }
    // Now that those they were made of are out of the way: "Lid" may be made of a Part called Lid.
    for (const uint32_t id : ids) doc.parts[size_t(doc.partIndex(id))].name.clear();
    for (size_t k = 0; k < groups.size(); ++k) doc.parts[size_t(doc.partIndex(ids[k]))].name = doc.uniquePartName(groups[k].name);
    return ids;
}

} // namespace sf
