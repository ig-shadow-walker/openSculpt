// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
#include "headless/Camera.h"

#include <glm/gtc/matrix_transform.hpp>

#include <algorithm>
#include <cmath>

namespace sf {

glm::quat Camera::orientation() const {
    return glm::angleAxis(yaw, glm::vec3(0, 1, 0)) * glm::angleAxis(pitch, glm::vec3(1, 0, 0)) * glm::angleAxis(roll, glm::vec3(0, 0, 1));
}
glm::vec3 Camera::position() const { return target + orientation() * glm::vec3(0, 0, distance); }
glm::vec3 Camera::forward() const { return orientation() * glm::vec3(0, 0, -1); }
glm::mat4 Camera::view() const { return glm::translate(glm::mat4_cast(glm::conjugate(glm::normalize(orientation()))), -position()); }

glm::mat4 Camera::projection() const {
    glm::mat4 lens(1.0f);
    lens[3] = glm::vec4(shift, 0.0f, 1.0f);
    if (!ortho) return lens * glm::perspective(fovY, aspect, nearPlane(), farPlane());
    const float h = distance * std::tan(fovY * 0.5f);
    return lens * glm::ortho(-h * aspect, h * aspect, -h, h, -farPlane(), farPlane());
}

void Camera::frame(const AABB& box, float pad) {
    if (!box.valid()) return;
    target = box.center();
    const float radius = std::max(glm::length(box.extent()) * 0.5f, 1e-4f);
    const float half = std::atan(std::min(1.0f, std::max(aspect, 1e-3f)) * std::tan(fovY * 0.5f)); // (its height, or its width in an upright picture)
    distance = radius / std::sin(half) * pad;
    shift = glm::vec2(0.0f);
}

} // namespace sf
