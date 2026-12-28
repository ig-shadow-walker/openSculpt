// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Pictures of the scene without a graphics card: a rasteriser on the thread pool. Made to be LOOKED AT by whoever sculpts,
// a model as often as a person: light that shows form from every side, creases darkened a little so parts tell themselves
// apart, and colours that come out as they were painted.
#pragma once
#include "core/Document.h"
#include "core/Image.h"
#include "headless/Camera.h"

#include <glm/glm.hpp>

namespace sf {

struct RenderLook {
    glm::vec3 background{0.93f}; // sRGB
    bool marks = false;          // the mask and the face groups show
    bool wire = false;           // the polygons' edges (a quad's diagonal is none)
    bool clay = false;           // form alone: no colours
    bool flat = false;           // every polygon by itself
};

// `out` gets width x height RGBA8, top row first; alpha says how much of a pixel is the model.
void renderScene(Document& doc, const Camera& camera, int width, int height, const RenderLook& look, Image& out);

// Everything shown, as a box: what "the whole model" is to a camera. The Boolean's cutters are not in it.
AABB shownBounds(const Document& doc);

} // namespace sf
