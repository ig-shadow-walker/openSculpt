// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
#include "headless/Engine.h"

#include "core/BrushAlpha.h"
#include "core/BrushLibrary.h"
#include "core/BrushRecipe.h"
#include "core/ExtractMirror.h"
#include "core/LitSphere.h"
#include "core/Multires.h"
#include "core/Parts.h"
#include "core/Primitives.h"
#include "core/StarterMeshes.h"
#include "core/Texture.h"
#include "headless/Talk.h"

#include <algorithm>
#include <map>

namespace sf {

using talk::Obj;
using talk::put;

Engine::Engine() { loadBrushLibrary(doc_); }

namespace {
// Json arguments to a command's. False when they are none.
bool argsFrom(const Json& from, Args& out) {
    if (from.isNull()) return true;
    if (!from.isObject()) return false;
    for (const auto& [key, value] : from.members()) {
        if (value.isBool()) out[key] = value.asBool();
        else if (value.isNumber()) out[key] = value.asNumber();
        else if (value.isString()) out[key] = value.asString();
        else out[key] = value.dump();
    }
    return true;
}
} // namespace

CommandResult Engine::run(const std::string& name, const Args& args) {
    CommandResult r = commands_.execute(doc_, name, args);
    if (r.ok) return r;
    // A tube or a bridge just made leaves the Part before it active (sculpting goes on there), and a step that shapes "the tube" or
    // "the bridge" means that one: the newest is selected and the command runs again.
    const auto onNewest = [&](const auto& wanted) {
        int newest = -1;
        for (int i = 0; i < doc_.partCount(); ++i)
            if (wanted(doc_.partMesh(i)) && doc_.parts[size_t(i)].visible && (newest < 0 || doc_.parts[size_t(i)].id > doc_.parts[size_t(newest)].id)) newest = i;
        if (newest < 0 || !commands_.execute(doc_, "part_select", {{"index", double(newest)}}).ok) return;
        r = commands_.execute(doc_, name, args);
    };
    if (r.message.rfind("The active Part is not a Tube Part", 0) == 0) onNewest([](const Mesh& m) { return !m.tube.empty() && !m.tube.curve; });
    else if (r.message.rfind("Bridge: that Part is not a bridge", 0) == 0) onNewest([](const Mesh& m) { return m.bridge.active(); });
    return r;
}

Json Engine::catalog() const {
    static const char* const kTypes[] = {"bool", "number", "string"};
    Json list = Json::array();
    for (const Command& c : commands_.all()) {
        Json params = Json::array();
        for (const ParamSpec& p : c.params) {
            Json q = Obj().set("name", p.name).set("type", kTypes[int(p.type)]).set("description", p.description);
            if (p.required) q.set("required", true);
            params.push(q);
        }
        list.push(Obj().set("name", c.name).set("description", c.description).set("params", params));
    }
    return list;
}

Json Engine::library() const {
    Json out = Json::object(), brushes = Json::array(), recipes = Json::array(), alphas = Json::array(), materials = Json::array(), starters = Json::array(), vdms = Json::array(),
         shapes = Json::array(), sets = Json::array();
    for (int i = 0; i <= int(BrushType::SmoothPeaks); ++i) brushes.push(brushName(BrushType(i)));
    for (const BrushRecipe& r : doc_.brushes) recipes.push(Obj().set("name", r.name).set("description", r.description));
    for (const BrushAlpha::Info& a : BrushAlpha::library()) alphas.push(Obj().set("name", a.name).set("group", a.family));
    for (int i = 0; i < litsphereCount(); ++i)
        if (isLitSphereListed(i)) materials.push(litsphereName(i));
    for (const StarterMesh& m : starterMeshes()) starters.push(Obj().set("id", m.id).set("name", m.name).set("description", m.description));
    for (const auto& v : doc_.vdms)
        if (v) vdms.push(v->name);
    for (const std::string& t : primitiveTypes()) shapes.push(t);
    for (const BuiltinInsertSet& s : builtinInsertSets()) sets.push(Obj().set("id", std::string(kBuiltinInsertSetPrefix) + s.id).set("name", s.name));
    put(out).set("ok", true).set("message", "").set("brushes", brushes).set("recipes", recipes).set("alphas", alphas).set("materials", materials);
    put(out).set("starters", starters).set("vdms", vdms).set("shapes", shapes).set("insertSets", sets);
    return out;
}

// What there is, for whoever has to choose the next step.
Json Engine::scene() const {
    Json out = Json::object(), parts = Json::array(), folders = Json::array();
    size_t shown = 0;
    for (int i = 0; i < doc_.partCount(); ++i) {
        const Part& p = doc_.parts[size_t(i)];
        const Mesh& m = doc_.partMesh(i);
        if (p.visible) shown += m.triangleCount();
        Json o = Obj().set("id", double(p.id)).set("name", p.name).set("visible", p.visible).set("triangles", double(m.triangleCount()));
        if (p.folder) o.set("folder", double(p.folder));
        if (p.boolean != PartBoolean::None) o.set("boolean", partBooleanName(p.boolean));
        if (doc_.linkCount(i) > 1) o.set("links", doc_.linkCount(i));
        if (p.mirrorOf) o.set("mirror", true);
        if (p.array.active()) o.set("array", p.array.count);
        if (p.glass.active()) o.set("glass", true);
        if (!m.tube.empty()) o.set("tube", true);
        if (m.hasColors()) o.set("painted", true);
        if (hasTexture(m)) o.set("textured", true);
        if (m.hasUvs()) o.set("uvs", true);
        parts.push(o);
    }
    for (const PartFolder& f : doc_.partFolders) folders.push(Obj().set("id", double(f.id)).set("name", f.name));
    const Mesh& m = doc_.mesh;
    put(out).set("ok", true).set("message", "").set("parts", parts).set("folders", folders).set("active", doc_.activePart).set("triangles", double(shown));
    put(out).set("name", doc_.assetName()).set("path", doc_.path).set("dirty", doc_.dirty());
    put(out).set("undo", doc_.undo.canUndo() ? doc_.undo.undoLabel() : std::string()).set("redo", doc_.canRedo() ? doc_.redoLabel() : std::string());
    put(out).set("levels", subdivLevelCount(m)).set("level", subdivCurrentLevel(m)).set("hasMask", m.hasMask()).set("hasPaint", m.hasColors()).set("hasGroups", m.hasFaceGroups());
    put(out).set("hasUvs", m.hasUvs()).set("hasQuads", m.hasQuads()).set("extract", doc_.extractPreview.id != 0);
    if (choosing()) {
        const int copy = doc_.partIndex(choice_->copy);
        Json originals = Json::array();
        for (const uint32_t id : choice_->originals)
            if (const int i = doc_.partIndex(id); i >= 0) originals.push(doc_.parts[size_t(i)].name);
        put(out).set("choice", Obj().set("copy", doc_.parts[size_t(copy)].name).set("originals", originals));
    }
    return out;
}

Json Engine::call(const Json& request) {
    Json out = Json::object();
    const std::string& op = request["op"].asString();
    const auto said = [&](const CommandResult& r) { return talk::say(out, r.ok, r.message), out; };
    if (op == "command") {
        Args args;
        if (!argsFrom(request["args"], args)) return said({false, "The settings are an object with one value for each name"});
        return said(run(request["name"].asString(), args));
    }
    if (op == "scene") return scene();
    if (op == "catalog") return put(out).set("ok", true).set("message", "").set("commands", catalog()), out;
    if (op == "library") return library();
    if (op == "begin") return begin(), said({true, ""});
    if (op == "end") {
        const bool same = end(request["undo"].asBool());
        return said({same, same ? "" : "not everything could be put back"});
    }
    if (op == "probe") return probe(request, out), out;
    if (op == "warp") return warp(request, out), out;
    if (op == "stats") return stats(uint32_t(request["id"].asNumber()), out), out;
    if (op == "view") return view(request, out), out;
    if (op == "project") return said(project(request));
    if (op == "save") return said(save(request["path"].asString(), request["mode"].asString(), uint32_t(request["part"].asNumber()), request["name"].asString()));
    if (op == "merge") return merge(request, out), out;
    if (op == "clean") return clean(request, out), out;
    if (op == "keep") return said(keep(request["which"].asString()));
    if (op == "job") return fileJob(request);
    // Pictures: a file's pixels, smaller when `size` says so; and pixels to a file, or without a path to a JPEG in memory.
    if (op == "picture") {
        std::string error;
        if (!Image::load(request["path"].asString(), picture_, error)) return said({false, error});
        put(out).set("fullWidth", picture_.width).set("fullHeight", picture_.height);
        if (const int most = int(request["size"].asNumber()); most > 0) picture_ = picture_.downscaled(most);
        if (request["cut"].asBool()) {
            bool cut = false;
            picture_ = picture_.withoutPlainBackground(&cut);
            out.set("cut", cut);
        }
        talk::say(out, true, "");
        put(out).set("width", picture_.width).set("height", picture_.height).set("pixels", double(reinterpret_cast<uintptr_t>(picture_.rgba.data())));
        return out;
    }
    if (op == "write") {
        Image image;
        image.width = int(request["width"].asNumber()), image.height = int(request["height"].asNumber());
        const auto* from = reinterpret_cast<const uint8_t*>(uintptr_t(request["pixels"].asNumber()));
        if (!from || image.width < 1 || image.height < 1) return said({false, "There is no picture"});
        image.rgba.assign(from, from + size_t(image.width) * size_t(image.height) * 4);
        std::string error;
        const std::string& path = request["path"].asString();
        if (path.empty()) {
            if (!image.encodeJpg(int(request["quality"].asNumber(82)), file_)) return said({false, "The picture could not be written"});
            put(out).set("bytes", double(reinterpret_cast<uintptr_t>(file_.data()))).set("size", double(file_.size()));
            return said({true, ""});
        }
        const bool jpg = path.ends_with(".jpg") || path.ends_with(".jpeg");
        return said({jpg ? image.saveJpg(path, int(request["quality"].asNumber(88)), error) : image.savePng(path, error), error});
    }
    return said({false, "Unknown op: " + op});
}

} // namespace sf
