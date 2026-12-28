// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// op "view": a picture of the model, and the camera it was taken with (which op "project" takes back).
#include "headless/View.h"

#include "headless/Engine.h"
#include "headless/Render.h"
#include "headless/Talk.h"

#include <algorithm>
#include <cmath>
#include <map>

namespace sf {

Json cameraJson(const Camera& c) {
    Json target = Json::array(), shift = Json::array();
    for (int i = 0; i < 3; ++i) target.push(double(c.target[i]));
    for (int i = 0; i < 2; ++i) shift.push(double(c.shift[i]));
    Json j = Json::object();
    talk::put(j).set("target", target).set("distance", double(c.distance)).set("yaw", double(c.yaw)).set("pitch", double(c.pitch));
    talk::put(j).set("roll", double(c.roll)).set("fov", double(c.fovY)).set("aspect", double(c.aspect)).set("ortho", c.ortho).set("shift", shift);
    return j;
}
Camera cameraFrom(const Json& j) {
    Camera c;
    const auto number = [&](const char* key, float fallback) { return j[key].isNumber() ? float(j[key].asNumber()) : fallback; };
    if (j["target"].items().size() == 3)
        for (int i = 0; i < 3; ++i) c.target[i] = float(j["target"].items()[size_t(i)].asNumber());
    if (j["shift"].items().size() == 2)
        for (int i = 0; i < 2; ++i) c.shift[i] = float(j["shift"].items()[size_t(i)].asNumber());
    c.distance = number("distance", c.distance), c.yaw = number("yaw", 0.0f), c.pitch = number("pitch", 0.0f);
    c.roll = number("roll", 0.0f), c.fovY = number("fov", c.fovY), c.aspect = number("aspect", 1.0f);
    c.ortho = j["ortho"].asBool();
    return c;
}

// side: front, back, left, right, top or bottom; or yaw and pitch in degrees (below 0 looks from above). size: the longer side in
// pixels; aspect: width over height. ortho: no perspective, fitted tightly. focus and radius: a spot instead of the whole model.
// marks: the mask and the face groups show. key: a background nothing on the model has, to cut its outline from. clay, flat,
// wire: form alone, faceted, with the polygons' edges. path: a file to write (.png or .jpg); without one the pixels stay in memory
// and `pixels` says where. The answer's right, up and half say where a pixel is in space.
void Engine::view(const Json& request, Json& out) {
    const float aspect = request["aspect"].isNumber() ? std::clamp(float(request["aspect"].asNumber()), 0.2f, 5.0f) : 1.0f;
    const int size = request["size"].isNumber() ? std::clamp(int(request["size"].asNumber()), 16, 4096) : 1024;
    AABB box = shownBounds(doc_);
    if (!box.valid()) return talk::say(out, false, "There is no model to look at");
    Camera cam;
    if (request["camera"].isObject()) {
        cam = cameraFrom(request["camera"]);
    } else {
        cam.aspect = aspect;
        static const std::map<std::string, std::pair<float, float>> kSides = {{"front", {0, 0}},  {"back", {180, 0}}, {"right", {90, 0}},
                                                                             {"left", {-90, 0}}, {"top", {0, -90}},  {"bottom", {0, 90}}};
        const auto it = kSides.find(request["side"].asString());
        if (it != kSides.end()) cam.yaw = glm::radians(it->second.first), cam.pitch = glm::radians(it->second.second);
        if (request["yaw"].isNumber()) cam.yaw = glm::radians(float(request["yaw"].asNumber()));
        if (request["pitch"].isNumber()) cam.pitch = glm::radians(float(request["pitch"].asNumber()));
        cam.ortho = request["ortho"].asBool();
        if (request["focus"].items().size() == 3 && request["radius"].asNumber() > 0.0) {
            const glm::vec3 at = talk::vec3From(request["focus"], glm::vec3(0.0f)), r(float(request["radius"].asNumber()));
            box.min = at - r, box.max = at + r;
        }
        cam.frame(box, 1.12f);
        // As large as its outline allows from here: a model seen from one side is smaller than the ball round it.
        const glm::mat3 turn(cam.view());
        const float t = std::tan(cam.fovY * 0.5f);
        float need = 1e-4f;
        for (int k = 0; k < 8; ++k) {
            const glm::vec3 corner((k & 1) ? box.max.x : box.min.x, (k & 2) ? box.max.y : box.min.y, (k & 4) ? box.max.z : box.min.z);
            const glm::vec3 at = turn * (corner - box.center());
            need = std::max(need, std::max(std::abs(at.y), std::abs(at.x) / aspect) * 1.08f / t + (cam.ortho ? 0.0f : at.z));
        }
        cam.distance = need;
    }
    const int width = cam.aspect >= 1.0f ? size : std::max(1, int(std::lround(float(size) * cam.aspect)));
    const int height = cam.aspect >= 1.0f ? std::max(1, int(std::lround(float(size) / cam.aspect))) : size;
    RenderLook look;
    look.marks = request["marks"].asBool(), look.wire = request["wire"].asBool(), look.clay = request["clay"].asBool(), look.flat = request["flat"].asBool();
    if (request["key"].asBool()) look.background = glm::vec3(1.0f, 0.0f, 1.0f);
    renderScene(doc_, cam, width, height, look, picture_);
    std::string error;
    bool ok = true;
    if (const std::string& path = request["path"].asString(); !path.empty()) {
        Image solid = picture_;
        for (size_t i = 3; i < solid.rgba.size(); i += 4) solid.rgba[i] = request["clear"].asBool() ? solid.rgba[i] : 255;
        ok = path.ends_with(".jpg") || path.ends_with(".jpeg") ? solid.saveJpg(path, 88, error) : solid.savePng(path, error);
    }
    talk::say(out, ok, ok ? "" : "The picture could not be written: " + error);
    talk::put(out).set("camera", cameraJson(cam)).set("width", width).set("height", height).set("pixels", double(reinterpret_cast<uintptr_t>(picture_.rgba.data())));
    const glm::mat4 seen = cam.view();
    Json right = Json::array(), up = Json::array();
    for (int i = 0; i < 3; ++i) right.push(double(seen[i][0])), up.push(double(seen[i][1]));
    talk::put(out).set("right", right).set("up", up).set("half", double(cam.distance * std::tan(cam.fovY * 0.5f)));
}

} // namespace sf
