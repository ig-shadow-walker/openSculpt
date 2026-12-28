// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// A rebuilt copy of one or more Parts that stands next to them, so both can be looked at before one is kept. Standing there,
// and each way to choose, is one undo step.
#pragma once

#include "core/Mesh.h"

#include <cstdint>
#include <string>
#include <vector>

namespace sf {

struct Document;

// Adds `made` (in scene space, where its originals are) as a Part next to everything shown, on the side `towards` points to (the
// camera's right: seen from there, neither is in front of the other), and
// makes it the active one. `word` is what it is ("Retopo"): the undo step, and its name after a single original's ("Boot retopo").
// `earlier`: the id of a copy this one takes the place of (0: none). Returns the new Part's index.
int standBeside(Document& doc, Mesh made, const std::vector<uint32_t>& originals, const glm::vec3& towards, const std::string& word, uint32_t earlier = 0);

// The copy is what is wanted: it goes where its originals are, and they go. A single original keeps its name, its place in the
// list and its settings, and gets the copy's surface. False when the copy or all of its originals are gone.
bool keepCopy(Document& doc, uint32_t copy, const std::vector<uint32_t>& originals, const std::string& label);
// The originals stay as they are and the copy goes.
bool keepOriginals(Document& doc, uint32_t copy, const std::string& label);

} // namespace sf
