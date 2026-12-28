// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// The shading a file came with, kept beside its mesh. Reading a file joins the points along its seams and works the normals
// out again, all smooth: right for a surface somebody goes on to sculpt, and wrong for one that is handed back with only its
// layout changed or its holes closed, where a table's edges came back round. This remembers the normals of every triangle by
// where its corners are, so it holds however the triangles are put in order since, and new ones may come in between.
#pragma once

#include "core/Mesh.h"

#include <cstdint>
#include <vector>

namespace sf {

class CornerNormals {
public:
    void add(const glm::vec3 (&corners)[3], const glm::vec3 (&normals)[3]);
    // For the readers: `normals` holds one per triangle corner of `read`, whose point v became point `movedTo[v]` of `welded`
    // (weldImported). A normal of no length stands for the triangle's own.
    void addRead(const Mesh& read, const std::vector<glm::vec3>& normals, const std::vector<uint32_t>& movedTo, const Mesh& welded);
    bool empty() const { return known_.empty(); }
    // Per triangle corner of `mesh`: the normals its triangle came with. A triangle that isn't from the file (a patch) is
    // smooth in itself, and goes on from the surface around it where the two meet without an edge.
    std::vector<glm::vec3> onto(const Mesh& mesh) const;

private:
    struct Known {
        uint64_t key;       // of the three corners, in any order
        uint64_t corner[3]; // of each
        glm::vec3 normal[3];
    };
    std::vector<Known> known_;
};

} // namespace sf
