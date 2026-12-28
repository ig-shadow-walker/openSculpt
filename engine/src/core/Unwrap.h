// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// A new layout for a model that is otherwise left as it is: the surface cut into as few islands as lie flat without much
// stretch (core/AutoUv.h, core/JoinIslands.h), all at one density, and its texture moved over to them. For the page's Smart
// UV, which has one button: an unwrap that can't be done says so, it never falls back to a rough one.
#pragma once

#include "core/Mesh.h"

#include <functional>
#include <string>

namespace sf {

struct UnwrapOptions {
    bool bake = true;           // move the texture to the new layout; else the model comes without one
    double cutSeconds = 180.0;  // cutting may take this long,
    double joinSeconds = 30.0;  // and joining (then what is joined so far is the result)
};

struct UnwrapSide {
    size_t islands = 0;
    float used = 0.0f;    // the share of the texture they cover (overlaps count once for each)
    float stretch = 0.0f; // as uvStretchStats
};
struct UnwrapReport {
    UnwrapSide before, after; // (before: all 0 for a model without a layout)
};

// `progress` hears 0..1 of the whole job; false from it cancels ("Cancelled"). On failure `mesh` is as it was.
bool unwrap(Mesh& mesh, const UnwrapOptions& options, std::string& error, const std::function<bool(float)>& progress = {},
            UnwrapReport* report = nullptr);

// The layout alone, as it is for a texture of `size`: cut, joined into fewer islands and packed. `cutTimedOut` (optional) says that
// it was given up for the time it took.
bool layIslands(Mesh& mesh, int size, float cutSeconds, float joinSeconds, std::string& error, const std::function<bool(float)>& progress = {},
                bool* cutTimedOut = nullptr);

} // namespace sf
