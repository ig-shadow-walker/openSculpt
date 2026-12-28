// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Writing JSON answers in a row, and reading vectors out of requests.
#pragma once
#include "core/Json.h"

#include <glm/glm.hpp>

#include <string>
#include <utility>

namespace sf::talk {
// Json::set answers the value it stored; these answer the object, so its members can be written in a row.
class Obj {
public:
    Obj&& set(const std::string& key, Json v) && { return json_.set(key, std::move(v)), std::move(*this); }
    operator Json() && { return std::move(json_); }

private:
    Json json_ = Json::object();
};
class Put {
public:
    explicit Put(Json& json) : json_(json) {}
    const Put& set(const std::string& key, Json v) const { return json_.set(key, std::move(v)), *this; }

private:
    Json& json_;
};
inline Put put(Json& json) { return Put(json); }
inline void say(Json& out, bool ok, const std::string& message) { put(out).set("ok", ok).set("message", message); }

inline glm::vec3 vec3From(const Json& j, const glm::vec3& fallback) {
    if (j.items().size() != 3) return fallback;
    glm::vec3 v;
    for (int i = 0; i < 3; ++i) v[i] = float(j.items()[size_t(i)].asNumber());
    return v;
}
inline Json vec3Json(const glm::vec3& v) {
    Json out = Json::array();
    for (int i = 0; i < 3; ++i) out.push(double(v[i]));
    return out;
}
} // namespace sf::talk
