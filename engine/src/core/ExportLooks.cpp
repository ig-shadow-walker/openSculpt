// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/ExportLooks.h"

#include "core/Document.h"
#include "core/PartArray.h"
#include "core/PartBoolean.h"
#include "core/Parts.h"
#include "core/TextureAtlas.h"
#include "core/TextureTransfer.h"

#include <algorithm>
#include <deque>
#include <map>

namespace sf {

namespace {

bool hasLook(const Mesh& m) { return hasVertexPaint(m) || hasTexture(m); }

// `m` as a file needs it. A mesh whose points are all white has nothing to say with them.
Mesh dressed(const Mesh& m, bool always) {
    Mesh out = m;
    paintIntoTexture(out, always);
    return out;
}

bool shown(const Document& doc, int i) {
    return (doc.partCount() == 1 || doc.parts[size_t(i)].visible) && doc.partMesh(i).triangleCount() > 0;
}

bool listed(const Document& doc, int i, const std::vector<uint32_t>& ids) {
    return std::find(ids.begin(), ids.end(), doc.parts[size_t(i)].id) != ids.end() && doc.partMesh(i).triangleCount() > 0;
}

// Every visible Part and array copy where it is, dressed (once for all that share a mesh).
struct Placed {
    std::deque<Mesh> meshes;
    std::vector<const Mesh*> refs;
    std::vector<int> part;
};
void placeAll(const Document& doc, bool always, Placed& out, const std::vector<uint32_t>* only = nullptr) {
    std::map<const PartData*, Mesh> looks;
    for (int i = 0; i < doc.partCount(); ++i) {
        if (only ? !listed(doc, i, *only) : !shown(doc, i)) continue;
        const PartData* data = doc.parts[size_t(i)].data.get();
        auto it = looks.find(data);
        if (it == looks.end()) it = looks.emplace(data, dressed(doc.partMesh(i), always)).first;
        std::vector<glm::mat4> places = partArrayCopies(doc, i);
        places.insert(places.begin(), doc.parts[size_t(i)].transform);
        for (const glm::mat4& m : places) {
            out.refs.push_back(&out.meshes.emplace_back(placedMesh(it->second, m)));
            out.part.push_back(i);
        }
    }
}

bool anyLook(const Document& doc) {
    for (int i = 0; i < doc.partCount(); ++i)
        if (shown(doc, i) && hasLook(doc.partMesh(i))) return true;
    return false;
}

} // namespace

std::vector<MeshObjectRef> visiblePartsWithLooks(const Document& doc) {
    std::vector<MeshObjectRef> objects = visiblePartObjects(doc, true);
    const bool any = std::any_of(objects.begin(), objects.end(), [](const MeshObjectRef& o) { return hasLook(*o.mesh); });
    if (!any) return objects;
    for (MeshObjectRef& o : objects) {
        if (o.instanceOf >= 0) {
            o.mesh = objects[size_t(o.instanceOf)].mesh;
            continue;
        }
        const bool glass = o.glass.active();
        if (hasTexture(*o.mesh) && !o.mesh->hasColors()) continue; // (as it is)
        if (glass && !hasLook(*o.mesh)) continue;                  // (glass has a material of its own)
        o.owned = std::make_shared<const Mesh>(dressed(*o.mesh, !glass));
        o.mesh = o.owned.get();
    }
    return objects;
}

Mesh mergedWithLooks(const Document& doc) {
    if (!anyLook(doc)) return mergedVisibleMesh(doc);
    Placed placed;
    placeAll(doc, true, placed);
    if (placed.refs.size() == 1) return std::move(placed.meshes.front());
    return mergeWithLooks(placed.refs);
}

std::deque<Mesh> placedWithLooks(const Document& doc, const std::vector<uint32_t>& ids) {
    bool any = false;
    for (int i = 0; i < doc.partCount(); ++i) any |= listed(doc, i, ids) && hasLook(doc.partMesh(i));
    Placed placed;
    placeAll(doc, any, placed, &ids);
    return std::move(placed.meshes);
}

Mesh mergedWithLooks(const Document& doc, const std::vector<uint32_t>& ids) {
    std::deque<Mesh> placed = placedWithLooks(doc, ids);
    if (placed.empty()) return {};
    if (placed.size() == 1) return std::move(placed.front());
    std::vector<const Mesh*> refs;
    for (const Mesh& m : placed) refs.push_back(&m);
    return mergeWithLooks(refs); // (without a look among them: mergeMeshes)
}

bool fusedWithLooks(const Document& doc, Mesh& out, std::string& error) {
    const bool looks = anyLook(doc);
    Placed placed;
    placeAll(doc, looks, placed);
    if (placed.refs.empty()) return error = "Nothing visible to export", false;
    if (placed.refs.size() == 1) return out = std::move(placed.meshes.front()), true;
    std::vector<BooleanOperand> operands;
    for (size_t k = 0; k < placed.refs.size(); ++k) {
        const Part& p = doc.parts[size_t(placed.part[k])];
        BooleanOperand o;
        o.mesh = *placed.refs[k];
        o.mesh.uvs.clear(), o.mesh.texture.reset(); // (the surface gets a layout of its own)
        o.mode = p.boolean == PartBoolean::None || k == 0 ? PartBoolean::Add : p.boolean;
        o.blend = p.booleanBlend;
        o.partId = p.id, o.name = p.name;
        operands.push_back(std::move(o));
    }
    if (!combineOperands(std::move(operands), BooleanSceneOptions{}, out, error)) return false;
    if (out.triangleCount() == 0) return error = "nothing is left of them", false;
    out.clearColors();
    out.uvs.clear(), out.texture.reset();
    if (!looks) return true;
    const Mesh side = mergeWithLooks(placed.refs);
    if (!hasTexture(side)) return true;
    boxUv(out, std::max(side.texture->width, side.texture->height), out.uvs); // (false: tight, but laid out)
    std::string why;
    if (!transferTextureFromSurface(side, out, why)) return error = why, false;
    return true;
}

} // namespace sf
