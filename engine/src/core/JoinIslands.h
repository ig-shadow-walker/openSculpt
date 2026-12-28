// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Fewer, larger UV islands. Auto UV (xatlas) cuts wherever the surface bends and never looks back, so a smooth statue comes
// out in hundreds of small islands, each with a seam around it. Here neighbours are laid flat together again, the pair with
// the longest seam between them first, and stay together where that costs next to no stretch.
#pragma once

#include "core/Mesh.h"
#include "core/Uv.h"

#include <functional>
#include <vector>

namespace sf {

struct JoinIslandsOptions {
    float stretch = 0.12f;   // what a joined island may be stretched on average (as uvStretchStats: 1 is twice as long)
    float fill = 0.0f;       // and how much of the smallest box around it it has to fill: long bent ones pack badly
    size_t most = 2500;      // triangles in one island: past this few pairs still hold, and finding out takes most of the time
    double seconds = 30.0;   // then what is joined so far is the result
};

struct JoinIslandsResult {
    size_t before = 0, after = 0; // islands
};

// `mesh` has UVs. Joined islands get new ones at the size of the surface, the others are scaled to it: nothing is packed, so
// islands lie over each other until uvPack, which takes `topo` (filled here, as the islands can't be told by their UVs then).
// `progress` (0..1) returning false stops it: false then, with the UVs as they were.
bool joinIslands(Mesh& mesh, const JoinIslandsOptions& options, UvTopology& topo, JoinIslandsResult& result,
                 const std::function<bool(float)>& progress = {});

} // namespace sf
