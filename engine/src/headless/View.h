// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include "core/Json.h"
#include "headless/Camera.h"

namespace sf {

Json cameraJson(const Camera& c);
Camera cameraFrom(const Json& j);

} // namespace sf
