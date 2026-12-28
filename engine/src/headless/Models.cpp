// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Whole models: writing the scene to a file, merging Parts that belong together, a clean copy with few polygons, and the jobs that
// need no scene at all (a model file in, a changed one out). From SculptForge's web/WebExport, WebMerge, WebRetopo and RetopoMain.
#include "headless/Engine.h"

#include "core/Beside.h"
#include "core/CornerNormals.h"
#include "core/ExportLooks.h"
#include "core/MapExport.h"
#include "core/MergeParts.h"
#include "core/MeshCheck.h"
#include "core/Parts.h"
#include "core/QRemeshGuides.h"
#include "core/Retopologize.h"
#include "core/Texture.h"
#include "core/TextureAtlas.h"
#include "core/TextureChannels.h"
#include "core/Unwrap.h"
#include "core/Watertight.h"
#include "headless/Talk.h"
#include "io/FbxIO.h"
#include "io/GltfIO.h"
#include "io/ObjIO.h"
#include "io/PlyIO.h"
#include "io/StlIO.h"
#include "io/UsdIO.h"

#include <algorithm>
#include <cstdint>

namespace sf {

namespace {

using talk::Obj;
using talk::put;

// Above 90 the colours are kept at full size (stb_image_write halves them below): a packed map has a value in each of them.
constexpr int kJpeg = 93;

FbxExportOptions fbxOptions() {
    FbxExportOptions o;
    o.scale = 100.0f; // (FBX counts in centimetres)
    o.embedTextures = true;
    return o;
}

Json counted(size_t triangles, size_t quads, size_t vertices) {
    return Obj().set("polygons", double(triangles - quads)).set("quads", double(quads)).set("vertices", double(vertices)); // (a quad is two triangles in the mesh)
}
Json counted(const Mesh& m) { return counted(m.triangleCount(), m.quadCount(), m.vertexCount()); }

std::string endingOf(const std::string& path) {
    const size_t dot = path.rfind('.');
    std::string out = dot == std::string::npos ? "" : path.substr(dot + 1);
    std::transform(out.begin(), out.end(), out.begin(), [](unsigned char c) { return char(std::tolower(c)); });
    return out;
}

struct Whole {
    Mesh mesh;
    CornerNormals shading; // as the file has it
    bool twoSided = false; // some of it is drawn from behind too
    Json before;
};

// A layout that runs out of the texture's square, so that the picture repeats.
bool repeats(const Mesh& m) {
    if (!hasTexture(m)) return false;
    return std::any_of(m.uvs.begin(), m.uvs.end(), [](const glm::vec2& uv) { return !(uv.x > -0.01f && uv.x < 1.01f && uv.y > -0.01f && uv.y < 1.01f); });
}

// The file as one mesh with one texture.
bool readWhole(const std::string& path, Whole& whole, std::string& error) {
    Mesh& out = whole.mesh;
    std::vector<MeshObject> objects;
    Mesh one;
    SplatCloud splats;
    const std::string kind = endingOf(path);
    bool ok = false;
    if (kind == "glb" || kind == "gltf") ok = loadGltf(path, objects, error, nullptr, &whole.shading);
    else if (kind == "fbx") ok = loadFbx(path, objects, error, &whole.shading);
    else if (kind == "obj") ok = loadObj(path, objects, error);
    else if (kind == "usd" || kind == "usda" || kind == "usdz") ok = loadUsd(path, objects, splats, error);
    else if (kind == "stl") ok = loadStl(path, one, error);
    else if (PlyContent content; kind == "ply") ok = loadPly(path, one, splats, content, error);
    else error = "It reads glb, gltf, fbx, obj, stl, ply and usd files";
    if (!ok) return false;
    if (one.triangleCount() > 0) objects.push_back({"", std::move(one)});
    std::erase_if(objects, [](const MeshObject& o) { return o.mesh.triangleCount() == 0; });
    if (objects.empty()) return error = "The model is empty", false;
    for (MeshObject& o : objects) orientWinding(o.mesh); // (closed pieces face outward)

    size_t triangles = 0, quads = 0, vertices = 0;
    bool look = false;
    for (const MeshObject& o : objects) {
        triangles += o.mesh.triangleCount(), quads += o.mesh.quadCount(), vertices += o.mesh.vertexCount();
        look |= hasTexture(o.mesh) || hasVertexPaint(o.mesh);
        whole.twoSided |= o.twoSided;
    }
    whole.before = counted(triangles, quads, vertices);
    std::vector<const Mesh*> parts;
    for (MeshObject& o : objects) {
        paintIntoTexture(o.mesh, look);
        parts.push_back(&o.mesh);
    }
    if (parts.size() == 1 && !repeats(*parts.front())) out = std::move(objects.front().mesh);
    else out = look ? mergeWithLooks(parts) : mergeMeshes(parts);
    return true;
}

bool writeWhole(const std::string& path, const Mesh& m, const CornerNormals* shading, bool twoSided, int jpeg, std::string& error) {
    const std::string kind = endingOf(path);
    if (kind == "fbx") {
        FbxExportOptions fbx = fbxOptions();
        fbx.jpeg = jpeg, fbx.shading = shading;
        return saveFbx(path, "Model", {&m}, fbx, error);
    }
    if (kind == "obj") return saveObj(path, m, error);
    if (kind == "stl") return saveStl(path, m, error);
    if (kind != "glb") return error = "It writes glb, fbx, obj and stl files", false;
    MeshObjectRef model{"Model", &m};
    model.shading = shading, model.twoSided = twoSided;
    return saveGlb(path, std::vector<MeshObjectRef>{model}, "Model", error, nullptr, jpeg);
}

Json side(const UnwrapSide& layout) { return Obj().set("islands", double(layout.islands)).set("used", double(layout.used)).set("stretch", double(layout.stretch)); }

RetopologizeOptions cleanOptions(const Json& request) {
    RetopologizeOptions options;
    options.quads = request["quads"].asBool(true);
    options.polygons = int(std::clamp(request["polygons"].asNumber(8000), 100.0, 200'000.0));
    options.bake = request["bake"].asBool(true);
    return options;
}

} // namespace

// The scene, or one Part of it. mode "parts": one object per Part. "merge": one object, the Parts as they are inside it. "fuse": one
// closed surface; the Parts' own Booleans count, the others are added. `called`: the model's name in the file. The scene itself stays as it is.
CommandResult Engine::save(const std::string& path, const std::string& mode, uint32_t part, const std::string& called) {
    std::string error;
    const std::string kind = endingOf(path);
    if (kind != "glb" && kind != "fbx" && kind != "obj" && kind != "stl" && kind != "ply" && kind != "usda" && kind != "usdz")
        return {false, "It writes glb, fbx, obj, stl, ply, usda and usdz files"};
    const std::string name = called.empty() ? doc_.assetName() : called;
    const bool one = part != 0 || mode == "merge" || mode == "fuse" || kind == "stl" || kind == "ply";
    if (!one) {
        const std::vector<MeshObjectRef> objects = visiblePartsWithLooks(doc_);
        if (objects.empty()) return {false, "Nothing visible to export"};
        size_t triangles = 0;
        for (const MeshObjectRef& o : objects) triangles += o.mesh->triangleCount();
        bool ok = false;
        if (kind == "fbx") {
            std::vector<Mesh> placed; // (an FBX object here has no place of its own)
            placed.reserve(objects.size());
            std::vector<FbxObject> list;
            for (const MeshObjectRef& o : objects) {
                placed.push_back(placedMesh(*o.mesh, o.transform));
                list.push_back({o.name, {&placed.back()}});
            }
            FbxExportOptions o = fbxOptions();
            o.layers = false;
            ok = saveFbx(path, list, o, error);
        } else if (kind == "obj") {
            ok = saveObj(path, objects, error);
        } else if (kind == "glb") {
            ok = saveGlb(path, objects, name, error);
        } else {
            ok = saveUsd(path, objects, nullptr, name, error);
        }
        if (!ok) return {false, error};
        return {true, "Exported " + std::to_string(objects.size()) + (objects.size() == 1 ? " part, " : " parts, ") + std::to_string(triangles) + " triangles"};
    }
    Mesh out;
    if (part) out = mergedWithLooks(doc_, {part});
    else if (mode != "fuse") out = mergedWithLooks(doc_);
    else if (!fusedWithLooks(doc_, out, error)) return {false, "The parts could not be fused: " + error};
    if (out.triangleCount() == 0) return {false, "Nothing visible to export"};
    bool ok = false;
    if (kind == "fbx") ok = saveFbx(path, name, {&out}, fbxOptions(), error);
    else if (kind == "glb") ok = saveGlb(path, out, name, error);
    else if (kind == "obj") ok = saveObj(path, out, error);
    else if (kind == "stl") ok = saveStl(path, out, error);
    else if (kind == "ply") ok = savePlyMesh(path, out, error);
    else ok = saveUsd(path, &out, nullptr, name, error);
    if (!ok) return {false, error};
    return {true, "Exported " + std::to_string(out.triangleCount()) + " triangles"};
}

// Parts that belong together made one, with one layout and one texture (core/MergeParts.h): {groups: [{name, parts: [id, ...]}],
// check}. `check`: only whether these can be, and why not.
void Engine::merge(const Json& request, Json& out) {
    std::vector<MergeGroup> groups;
    for (const Json& one : request["groups"].items()) {
        MergeGroup g{one["name"].asString(), {}};
        for (const Json& id : one["parts"].items()) g.parts.push_back(uint32_t(id.asNumber()));
        groups.push_back(std::move(g));
    }
    if (const std::string why = whyNotMerge(doc_, groups); !why.empty()) return talk::say(out, false, why);
    if (choosing()) // Two versions of one thing, of which one goes: merging either would take the choice away.
        for (const MergeGroup& g : groups)
            for (const uint32_t id : g.parts)
                if (id == choice_->copy || std::find(choice_->originals.begin(), choice_->originals.end(), id) != choice_->originals.end())
                    return talk::say(out, false, "Choose first which to keep, the original or its clean copy");
    if (request["check"].asBool()) return talk::say(out, true, "");
    std::vector<Mesh> made;
    std::vector<MergeReport> reports;
    for (const MergeGroup& g : groups) {
        std::string error;
        MergeReport report;
        if (!mergePieces(mergeSource(doc_, g), made.emplace_back(), error, {}, &report)) return talk::say(out, false, error);
        reports.push_back(report);
    }
    const std::vector<uint32_t> ids = putMerged(doc_, groups, std::move(made), "Merge parts");
    if (ids.empty()) return talk::say(out, false, "The parts could not be put in place");
    Json list = Json::array();
    for (size_t k = 0; k < ids.size(); ++k)
        if (const int i = doc_.partIndex(ids[k]); i >= 0)
            list.push(Obj().set("id", double(ids[k])).set("name", doc_.parts[size_t(i)].name).set("triangles", double(reports[k].triangles))
                          .set("islands", double(reports[k].islands)).set("texture", double(reports[k].texture)).set("boxed", reports[k].boxed));
    talk::say(out, true, "Parts merged");
    put(out).set("made", list);
}

bool Engine::choosing() const {
    if (!choice_ || choice_->epoch != doc_.historyEpoch || doc_.partIndex(choice_->copy) < 0) return false;
    return std::any_of(choice_->originals.begin(), choice_->originals.end(), [&](uint32_t id) { return doc_.partIndex(id) >= 0; });
}

// The model, or a Part of it, rebuilt with few polygons and put next to the original: {quads, polygons, bake, part}. `part`: a Part's
// id; without it, everything that is shown. Which of the two stays is said with keep(). Asked again before that, the copy of the
// time before goes.
void Engine::clean(const Json& request, Json& out) {
    Choice next;
    const uint32_t wanted = uint32_t(request["part"].asNumber(0));
    for (const Part& p : doc_.parts)
        if (wanted ? p.id == wanted : p.visible) next.originals.push_back(p.id);
    uint32_t earlier = 0;
    if (choosing()) {
        std::vector<uint32_t> before;
        for (const uint32_t id : choice_->originals)
            if (doc_.partIndex(id) >= 0) before.push_back(id);
        const auto asked = [&](uint32_t id) { return std::find(next.originals.begin(), next.originals.end(), id) != next.originals.end(); };
        if (asked(choice_->copy) || std::any_of(before.begin(), before.end(), asked)) next.originals = before, earlier = choice_->copy;
    }
    if (next.originals.empty()) return talk::say(out, false, "There is no model to work on");
    RetopologizeOptions options = cleanOptions(request);
    size_t triangles = 0, quads = 0, vertices = 0;
    for (const uint32_t id : next.originals) {
        const Mesh& m = doc_.partMesh(doc_.partIndex(id));
        triangles += m.triangleCount(), quads += m.quadCount(), vertices += m.vertexCount();
    }
    // The lines drawn on the Part in hand (qremesh_guide), where the source has it.
    if (std::find(next.originals.begin(), next.originals.end(), doc_.activePartInfo().id) != next.originals.end()) {
        options.guides = remeshGuides(doc_.qremeshGuides);
        for (QRemeshGuide& g : options.guides)
            for (glm::vec3& point : g.points) point = glm::vec3(doc_.activePartInfo().transform * glm::vec4(point, 1.0f));
    }
    Mesh source = mergedWithLooks(doc_, next.originals), made;
    if (source.triangleCount() == 0) return talk::say(out, false, "There is no model to work on");
    std::string error;
    RetopologizeReport report;
    if (!retopologize(std::move(source), options, made, error, {}, &report)) return talk::say(out, false, error);
    const Json after = counted(made);
    const int i = standBeside(doc_, std::move(made), next.originals, glm::vec3(1.0f, 0.0f, 0.0f), "Retopo", earlier);
    next.copy = doc_.parts[size_t(i)].id, next.epoch = doc_.historyEpoch;
    talk::say(out, true, "Retopologized");
    put(out).set("before", counted(triangles, quads, vertices)).set("after", after).set("followed", report.followed).set("copy", doc_.parts[size_t(i)].name).set("id", double(next.copy));
    choice_ = std::move(next);
}

// `which`: "copy" (it takes the original's place), "original" or "both".
CommandResult Engine::keep(const std::string& which) {
    if (!choosing()) return {false, "There is no clean copy to choose about"};
    bool ok = true;
    if (which == "copy") ok = keepCopy(doc_, choice_->copy, choice_->originals, "Keep the retopo");
    else if (which == "original") ok = keepOriginals(doc_, choice_->copy, "Keep the original");
    else if (which != "both") return {false, "Keep the copy, the original or both"};
    if (ok) choice_.reset();
    return {ok, ok ? "" : "One of the two is gone already"};
}

// {job, path, to, ...}: the model at `path`, changed, written to `to` (glb, fbx, obj or stl).
//   "retopologize"  {quads, polygons, bake}               ->  {followed}                                         core/Retopologize.h
//   "unwrap"        {bake, cutSeconds, joinSeconds}       ->  {layout: {before, after: {islands, used, stretch}}}    core/Unwrap.h
//   "watertight"    {rebuild, detail, polygons}           ->  {already, holes, sheets, rebuilt, lost}            core/Watertight.h
// Every answer has before and after: {polygons, quads, vertices}, and quads and textured. png: textures inside stay PNG, not JPEG.
// With `already` (watertight: it was closed) nothing is written.
Json fileJob(const Json& request) {
    Json answer = Json::object();
    std::string error;
    const auto failed = [&](const std::string& why) {
        Json out = Json::object();
        talk::say(out, false, why);
        return out;
    };
    const std::string& job = request["job"].asString();
    Whole whole;
    if (!readWhole(request["path"].asString(), whole, error)) return failed(error);
    Mesh made;
    const CornerNormals* shading = nullptr; // (of a new surface: smooth)
    if (job == "retopologize") {
        RetopologizeReport report;
        if (!retopologize(std::move(whole.mesh), cleanOptions(request), made, error, {}, &report)) return failed(error);
        put(answer).set("followed", report.followed);
    } else if (job == "unwrap") {
        UnwrapOptions options;
        options.bake = request["bake"].asBool(true);
        options.cutSeconds = request["cutSeconds"].asNumber(options.cutSeconds);
        options.joinSeconds = request["joinSeconds"].asNumber(options.joinSeconds);
        UnwrapReport report;
        made = std::move(whole.mesh);
        if (!unwrap(made, options, error, {}, &report)) return failed(error);
        put(answer).set("layout", Obj().set("before", side(report.before)).set("after", side(report.after)));
        if (!whole.shading.empty()) shading = &whole.shading;
    } else if (job == "watertight") {
        WatertightOptions options;
        options.rebuild = request["rebuild"].asBool(false);
        options.resolution = int(std::clamp(request["detail"].asNumber(options.resolution), 64.0, 512.0));
        options.polygons = size_t(std::clamp(request["polygons"].asNumber(double(options.polygons)), 1000.0, 400'000.0));
        WatertightReport report;
        if (!makeWatertight(std::move(whole.mesh), options, made, report, error, {})) return failed(error);
        put(answer).set("already", report.already).set("holes", double(report.holes)).set("sheets", double(report.sheets)).set("rebuilt", report.rebuilt).set("lost", double(report.lost));
        if (!report.rebuilt && !whole.shading.empty()) shading = &whole.shading;
        whole.twoSided = false; // (closed: nobody sees its inside)
    } else {
        return failed("Not a job this does: " + job);
    }
    if (!answer["already"].asBool(false) && !writeWhole(request["to"].asString(), made, shading, whole.twoSided, request["png"].asBool(false) ? 0 : kJpeg, error)) return failed(error);
    talk::say(answer, true, "");
    put(answer).set("before", whole.before).set("after", counted(made)).set("quads", made.hasQuads()).set("textured", hasTexture(made));
    return answer;
}

} // namespace sf
