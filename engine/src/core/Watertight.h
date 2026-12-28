// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// A model made watertight: closed all around, every edge between exactly two triangles, as a 3D printer's slicer, a physics
// engine or a Boolean needs it. Two ways, for a page with one button:
//
// - Keep the surface: what is there stays, point for point and with its texture. Only what is wrong with it is repaired: the
//   holes get a cap in the colour around them, and a loose sheet nothing can cap (a cape, a leaf) gets a thin wall.
// - Rebuild: one new solid around everything, without the insides of parts that run through each other; its look is baked.
//
// A surface that can't be repaired is rebuilt instead, and the report says so.
#pragma once

#include "core/Mesh.h"

#include <functional>
#include <string>

namespace sf {

struct WatertightOptions {
    bool rebuild = false;
    int resolution = 256;     // of the rebuilt solid: voxels along its longest side
    size_t polygons = 60'000; // and how many triangles it may have
    float wall = 0.005f;      // how thick a loose sheet gets, of the model's longest side
    double cutSeconds = 60.0; // laying the solid out may take this long,
    double joinSeconds = 20.0; // and joining its islands (core/Unwrap.h)
};

struct WatertightReport {
    bool already = false; // it was closed: nothing was made
    size_t holes = 0;     // it had
    size_t sheets = 0;    // pieces that got a wall
    bool rebuilt = false;
    float lost = 0.0f;    // rebuilt: the share of what could be seen of the old surface that the solid has nothing near by for
};

// `source` is taken as it is shown (one mesh, looks as a texture). False with `error` on failure or cancel.
bool makeWatertight(Mesh source, const WatertightOptions& options, Mesh& out, WatertightReport& report, std::string& error,
                    const std::function<bool(float)>& progress = {});

} // namespace sf
