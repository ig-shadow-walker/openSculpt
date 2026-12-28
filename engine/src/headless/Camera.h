// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Where a picture is taken from: turned about a target, upright. From SculptForge's render/Camera.h, without what a hand on a
// mouse needs.
#pragma once
#include "core/Mesh.h"

#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

namespace sf {

class Camera {
public:
    glm::vec3 target{0.0f};
    float distance = 4.0f;
    float yaw = 0.0f;   // radians round the world's Y
    float pitch = 0.0f; // radians; below 0 looks from above
    float roll = 0.0f;
    float fovY = glm::radians(30.0f);
    float aspect = 1.0f;
    bool ortho = false; // shows what a perspective view would at the target's depth
    glm::vec2 shift{0.0f}; // lens shift, in normalised device units

    glm::quat orientation() const;
    glm::vec3 position() const;
    glm::vec3 forward() const;
    glm::mat4 view() const;
    glm::mat4 projection() const;
    // The whole box in view, centred. `pad`: the room round it (1.1 = 10%).
    void frame(const AABB& box, float pad = 1.1f);
    float nearPlane() const { return distance * 0.01f; }
    float farPlane() const { return distance * 100.0f; }
};

} // namespace sf
