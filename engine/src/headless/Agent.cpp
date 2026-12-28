// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// What an agent needs besides the commands: a list of steps as one undo step, places on the surface, the whole model moved to a
// picture's outline, and how much there is of something. From SculptForge's web/WebAgent.cpp.
#include "headless/Engine.h"

#include "core/Deform.h"
#include "core/Parts.h"
#include "core/ThreadPool.h"
#include "headless/Render.h"
#include "headless/Talk.h"

#include <algorithm>
#include <cmath>
#include <unordered_set>

namespace sf {

namespace {
constexpr int kMaxWarpGrid = 128;
using talk::vec3From;
using talk::vec3Json;
} // namespace

void Engine::begin() {
    batch_.reset(); // (its scope closes before the next one opens)
    batch_ = std::make_unique<StepBatch>(doc_);
}

// `undo`: back to how it was when the batch began. The undo command does it; what no step holds, a Part made without one or the
// list's order, is put back after. True when the scene is exactly as it was (or nothing was to be undone).
bool Engine::end(bool undo) {
    const std::unique_ptr<StepBatch> batch = std::move(batch_);
    if (!batch || !undo) return true;
    const HistoryDistance far = distanceToMark(doc_, batch->mark);
    if (far.valid && far.back > 0) commands_.execute(doc_, "undo", {});
    HistoryWalk walk = walkToMark(doc_, batch->mark);
    if (!walk.exact && batch->parts.removeAdded(doc_)) walk = walkToMark(doc_, batch->mark);
    batch->parts.restore(doc_);
    // Redo would bring back what the steps did before one failed: half of something nobody asked for.
    if (far.valid && far.back > 0) doc_.forgetUndone();
    if (const int i = doc_.partIndex(batch->active); i >= 0) doc_.selectPart(i);
    return walk.exact && sceneHash(doc_) == batch->mark.hash;
}

void Engine::probe(const Json& request, Json& out) {
    const glm::vec3 view = vec3From(request["view"], glm::vec3(0.0f, 0.0f, -1.0f));
    if (glm::length(view) < 1e-6f) return talk::say(out, false, "view needs a direction");
    const glm::vec3 dir = glm::normalize(view);
    const AABB box = shownBounds(doc_);
    if (!box.valid()) return talk::say(out, false, "There is no model");
    doc_.syncBvh();
    Json hits = Json::array();
    for (const Json& p : request["points"].items()) {
        const glm::vec3 at = vec3From(p, box.center());
        // From outside the model, whichever side of it the point is on.
        const glm::vec3 from = at - dir * (glm::length(at - box.center()) + glm::length(box.extent()) + 1e-3f);
        RayHit hit;
        const int part = nearestPartOnRayExcept(doc_, from, dir, {}, hit);
        Json one = Json::object();
        if (part >= 0) talk::put(one).set("point", vec3Json(hit.position)).set("normal", vec3Json(hit.normal)).set("part", doc_.parts[size_t(part)].name);
        hits.push(one);
    }
    talk::put(out).set("ok", true).set("message", "").set("hits", hits);
}

// Moves every shown Part by one field given over a view: the model's outline goes where a picture's is, without anything coming
// apart. A grid of cols x rows covers the rectangle `half` around `centre` in the plane of `right` and `up`, its first row at the
// top; x and y say how far each node moves along those, in scene units.
// What can't be reshaped this way (Forge Spheres, tubes) is left alone and named in `left`.
void Engine::warp(const Json& request, Json& out) {
    const auto said = [&](bool ok, const std::string& message) { talk::put(out).set("ok", ok).set("message", message); };
    const int cols = int(request["cols"].asNumber()), rows = int(request["rows"].asNumber());
    if (cols < 2 || rows < 2 || cols > kMaxWarpGrid || rows > kMaxWarpGrid) return said(false, "The grid is not usable");
    const size_t nodes = size_t(cols) * size_t(rows);
    const auto field = [&](const char* name) {
        std::vector<float> v;
        v.reserve(nodes);
        for (const Json& one : request[name].items()) v.push_back(std::isfinite(one.asNumber()) ? float(one.asNumber()) : 0.0f);
        if (v.size() != nodes) v.clear();
        return v;
    };
    const std::vector<float> x = field("x"), y = field("y");
    if (x.empty() || y.empty()) return said(false, "The field does not fit its grid");
    const glm::vec3 centre = vec3From(request["centre"], glm::vec3(0.0f));
    const glm::vec3 right = glm::normalize(vec3From(request["right"], glm::vec3(1, 0, 0))), up = glm::normalize(vec3From(request["up"], glm::vec3(0, 1, 0)));
    const float halfW = float(request["half"].items().size() == 2 ? request["half"].items()[0].asNumber() : 0.0);
    const float halfH = float(request["half"].items().size() == 2 ? request["half"].items()[1].asNumber() : 0.0);
    if (!(halfW > 0.0f) || !(halfH > 0.0f)) return said(false, "The field has no size");

    const auto moved = [&](const glm::vec3& p) {
        const glm::vec3 from = p - centre;
        const float u = std::clamp((glm::dot(from, right) / halfW * 0.5f + 0.5f) * float(cols - 1), 0.0f, float(cols - 1));
        const float v = std::clamp((0.5f - glm::dot(from, up) / halfH * 0.5f) * float(rows - 1), 0.0f, float(rows - 1));
        const int c = std::min(int(u), cols - 2), r = std::min(int(v), rows - 2);
        // (a cubic spline: with straight lines from node to node the grid itself would be seen in the surface)
        const auto weights = [](float t) {
            const float s = 1.0f - t;
            return glm::vec4(s * s * s, 3.0f * t * t * t - 6.0f * t * t + 4.0f, 3.0f * s * s * s - 6.0f * s * s + 4.0f, t * t * t) / 6.0f;
        };
        const glm::vec4 across = weights(u - float(c)), down = weights(v - float(r));
        const auto read = [&](const std::vector<float>& f) {
            float sum = 0.0f;
            for (int j = 0; j < 4; ++j) {
                const float* row = f.data() + size_t(std::clamp(r + j - 1, 0, rows - 1)) * size_t(cols);
                for (int i = 0; i < 4; ++i) sum += down[j] * across[i] * row[std::clamp(c + i - 1, 0, cols - 1)];
            }
            return sum;
        };
        return p + right * read(x) + up * read(y);
    };

    std::unordered_set<uint32_t> only;
    for (const Json& id : request["ids"].items()) only.insert(uint32_t(id.asNumber()));
    const uint32_t active = doc_.parts[size_t(doc_.activePart)].id;
    std::unordered_set<const void*> done; // (linked copies share a mesh: it is moved once, by the first of them)
    Json left = Json::array();
    size_t vertices = 0;
    for (int i = 0; i < doc_.partCount(); ++i) {
        const Part& part = doc_.parts[size_t(i)];
        if (!part.visible || part.mirrorOf || (!only.empty() && !only.count(part.id)) || !done.insert(part.data.get()).second) continue;
        doc_.selectPart(i);
        std::string error;
        if (!canDeformActivePart(doc_, "Fit", error)) {
            left.push(doc_.parts[size_t(i)].name);
            continue;
        }
        const glm::mat4 place = doc_.parts[size_t(i)].transform, home = glm::inverse(place);
        const bool apart = doc_.parts[size_t(i)].moved();
        std::vector<glm::vec3> to(doc_.mesh.positions.size());
        poolFor(to.size(), [&](size_t b, size_t e) {
            for (size_t v = b; v < e; ++v) {
                const glm::vec3& p = doc_.mesh.positions[v];
                to[v] = apart ? glm::vec3(home * glm::vec4(moved(glm::vec3(place * glm::vec4(p, 1.0f))), 1.0f)) : moved(p);
            }
        });
        const size_t count = commitDeformedPositions(doc_, to, "Fit to the picture", false, error);
        if (count == 0 && error.find("nothing moved") == std::string::npos) left.push(doc_.parts[size_t(i)].name);
        vertices += count;
    }
    if (const int i = doc_.partIndex(active); i >= 0) doc_.selectPart(i);
    talk::put(out).set("ok", vertices > 0).set("message", vertices > 0 ? "" : "Nothing moved").set("vertices", double(vertices)).set("left", left);
}

void Engine::stats(uint32_t id, Json& out) const {
    size_t triangles = 0, quads = 0, vertices = 0;
    int parts = 0;
    std::string name;
    AABB box;
    for (int i = 0; i < doc_.partCount(); ++i) {
        const Part& p = doc_.parts[size_t(i)];
        if (id ? p.id != id : !p.visible) continue;
        const Mesh& m = doc_.partMesh(i);
        triangles += m.triangleCount(), vertices += m.vertexCount(), ++parts;
        if (m.hasQuads()) quads += m.quadCount();
        if (const AABB b = doc_.partBounds(i); b.valid()) box.expand(b);
        name = p.name;
    }
    talk::put(out).set("ok", parts > 0).set("message", parts > 0 ? "" : "There is no such part");
    if (parts == 0) return;
    // (a face is a quad or a triangle that belongs to none)
    talk::put(out).set("name", id ? name : "").set("parts", parts).set("triangles", double(triangles)).set("faces", double(triangles - quads));
    talk::put(out).set("quads", double(quads)).set("vertices", double(vertices)).set("size", vec3Json(box.valid() ? box.extent() : glm::vec3(0.0f)));
}

} // namespace sf
