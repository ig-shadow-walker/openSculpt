// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Parts that belong together made one: a lid with its bands and rivets, or everything that is iron. Unlike Merge Down and Merge
// Visible it can be undone, and what comes out is a finished Part: one mesh with a layout of its own and one texture, onto which
// everything that was painted on them is moved, vertex paint and material maps too.
//
// In three steps, since cutting a detailed surface into islands takes seconds: the pieces are taken from the scene
// (mergeSource), put together on any thread (mergePieces), and take the place of the Parts they came from (putMerged).
#pragma once

#include "core/Mesh.h"

#include <cstdint>
#include <deque>
#include <functional>
#include <string>
#include <vector>

namespace sf {

struct Document;

struct MergeGroup {
    std::string name;            // what the new Part is called
    std::vector<uint32_t> parts; // the ids of those it is made of (one alone is laid out and textured the same way)
};

struct MergeReport {
    size_t triangles = 0, islands = 0;
    int texture = 0;   // its side, 0 = there was nothing painted
    bool boxed = false; // too detailed to be cut well: laid out from six sides instead, in more islands
};

// Why these can't be merged, in words for a person; empty when they can.
std::string whyNotMerge(const Document& doc, const std::vector<MergeGroup>& groups);

// The group's Parts where they stand, with their paint in textures. The scene is not touched.
std::deque<Mesh> mergeSource(const Document& doc, const MergeGroup& group);

// `progress` hears 0..1; false from it cancels ("Cancelled").
bool mergePieces(const std::deque<Mesh>& pieces, Mesh& out, std::string& error, const std::function<bool(float)>& progress = {},
                 MergeReport* report = nullptr);

// Puts `made` (one per group) in the place of the groups' Parts, all in one undo step. Returns the new Parts' ids; empty, with
// nothing changed, when a Part is gone.
std::vector<uint32_t> putMerged(Document& doc, const std::vector<MergeGroup>& groups, std::vector<Mesh> made, const std::string& label);

} // namespace sf
