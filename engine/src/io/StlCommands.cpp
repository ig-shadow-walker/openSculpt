// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "io/StlCommands.h"

#include "core/PartArray.h"
#include "core/Parts.h"
#include "io/StlIO.h"

#include <algorithm>
#include <cstdio>

namespace sf {

void registerStlCommands(CommandRegistry& reg) {
    using T = ParamSpec::Type;

    reg.add({"export_stl",
             "Export the visible Parts as one binary STL mesh for 3D printing, in millimetres with Z up (what "
             "slicers expect): 1 unit = 1 m in SculptForge becomes 1000 mm. A scene opened from an STL is written in "
             "that STL's unit (open's `unit`), so it comes back out with the numbers it went in with.",
             {{"path", T::String, "Output .stl path (UTF-8).", true},
              {"height_mm", T::Number, "Print height in millimetres: scales the model to this height (overrides scale).", false},
              {"scale", T::Number, "File units per SculptForge unit. Default 1000 (metres to millimetres), or the "
                                   "unit of the STL the scene was opened from.", false},
              {"z_up", T::Bool, "Turn Y up into Z up, so the model stands upright on the print bed. Default true.", false},
              {"only_active", T::Bool, "Export only the active Part (shown or not), not every visible Part. Default false.", false}},
             [](Document& doc, const Args& a) -> CommandResult {
                 const std::string path = argString(a, "path");
                 std::string err;
                 const bool onlyActive = argBool(a, "only_active", false);
                 Mesh merged; // no copy for a single Part (without an array: core/PartArray.h)
                 const Mesh& mesh = doc.partCount() == 1 && !doc.parts[0].array.active() ? doc.mesh : (merged = mergedVisibleMesh(doc, onlyActive));
                 StlExportOptions o;
                 o.heightMm = float(argNumber(a, "height_mm", 0.0));
                 o.scale = argNumber(a, "scale", doc.unitlessExportScale("stl"));
                 o.zUp = argBool(a, "z_up", true);
                 if (!saveStl(path, mesh, err, o)) return {false, err};
                 // The size as a slicer shows it (width x depth x height): STL numbers are read as millimetres.
                 std::string size;
                 if (o.zUp) {
                     const glm::vec3 e = mesh.bounds().extent();
                     const double s = o.heightMm > 0.0f ? double(o.heightMm) / e.y : o.scale;
                     char text[96];
                     std::snprintf(text, sizeof(text), ", %.1f x %.1f x %.1f mm", e.x * s, e.z * s, e.y * s);
                     size = text;
                 }
                 return {true, "Exported " + path + " (" + std::to_string(mesh.triangleCount()) + " triangles" + size + ")"};
             }});
}

} // namespace sf
