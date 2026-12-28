// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// The scene as files show it: vertex paint becomes a texture (core/TextureAtlas.h) and every Part keeps the maps it has,
// whether the Parts stay apart, are put in one object or are fused into one surface. The document is not touched.
#pragma once

#include "io/MeshObject.h"

#include <cstdint>
#include <deque>
#include <string>
#include <vector>

namespace sf {

struct Document;

// visiblePartObjects with linked copies as instances, painted Parts with their paint as a texture. When any Part has a
// look, the plain ones get a white texture: without a material, viewers show them as dark metal next to the others.
std::vector<MeshObjectRef> visiblePartsWithLooks(const Document& doc);

// mergedVisibleMesh (array copies included) with one texture for all of it, when any Part has a look.
Mesh mergedWithLooks(const Document& doc);
// The same of the listed Parts alone (their ids), shown or not.
Mesh mergedWithLooks(const Document& doc, const std::vector<uint32_t>& ids);

// The listed Parts (and their arrays' copies) one by one, each where it is in the scene, shown or not. When any has a look, all
// of them have a texture.
std::deque<Mesh> placedWithLooks(const Document& doc, const std::vector<uint32_t>& ids);

// One closed surface of the visible Parts, their arrays' copies included: a Part's own Boolean counts, the others are
// added. The looks are laid onto it as one texture. False with `error` when they can't be combined.
bool fusedWithLooks(const Document& doc, Mesh& out, std::string& error);

} // namespace sf
