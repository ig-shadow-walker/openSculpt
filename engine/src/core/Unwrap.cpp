// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "core/Unwrap.h"

#include "core/AutoUv.h"
#include "core/JoinIslands.h"
#include "core/Texture.h"
#include "core/TextureTransfer.h"
#include "core/Uv.h"

#include <algorithm>
#include <cmath>

namespace sf {

namespace {

UnwrapSide measured(const Mesh& mesh) {
    UnwrapSide side;
    if (mesh.uvs.size() != mesh.triangleCount() * 3) return side;
    side.islands = buildUvTopology(mesh).islandCount;
    side.stretch = uvStretchStats(mesh).mean;
    double used = 0.0;
    for (size_t c = 0; c + 2 < mesh.uvs.size(); c += 3) {
        const glm::vec2 a = mesh.uvs[c + 1] - mesh.uvs[c], b = mesh.uvs[c + 2] - mesh.uvs[c];
        used += 0.5 * std::abs(double(a.x) * double(b.y) - double(a.y) * double(b.x));
    }
    side.used = float(used);
    return side;
}

} // namespace

bool layIslands(Mesh& mesh, int size, float cutSeconds, float joinSeconds, std::string& error, const std::function<bool(float)>& progress,
                bool* cutTimedOut) {
    bool stopped = false;
    const auto at = [&](float from, float to) {
        return [&progress, &stopped, from, to](float f) { return !(stopped = stopped || (progress && !progress(from + (to - from) * std::clamp(f, 0.0f, 1.0f)))); };
    };
    AutoUvResult cut;
    if (!computeAutoUv(mesh.positions, mesh.triangles, size, cut, error, at(0.0f, 0.55f), autoUvQuadMates(mesh), cutSeconds)) {
        if (stopped) error = "Cancelled";
        else if (cutTimedOut) *cutTimedOut = cut.timedOut;
        return false;
    }
    Mesh laid;
    laid.positions = mesh.positions, laid.triangles = mesh.triangles, laid.uvs = std::move(cut.uvs);
    JoinIslandsOptions join;
    join.seconds = joinSeconds;
    join.fill = 0.4f; // (measured on a dozen models: a coat used 49% of its texture instead of 37%, for a few islands more)
    JoinIslandsResult joined;
    UvTopology islands;
    if (!joinIslands(laid, join, islands, joined, at(0.55f, 0.9f))) return error = "Cancelled", false;
    UvPackOptions pack;
    pack.resolution = size;
    pack.marginPx = float(2 * kTextureGutter);
    UvPackResult packed;
    if (!uvPack(laid, islands, {}, pack, packed, error, at(0.9f, 1.0f))) return false; // ("Cancelled" too)
    mesh.uvs = std::move(laid.uvs);
    return true;
}

bool unwrap(Mesh& mesh, const UnwrapOptions& options, std::string& error, const std::function<bool(float)>& progress, UnwrapReport* report) {
    const auto at = [&](float from, float to) {
        return [&progress, from, to](float f) { return !progress || progress(from + (to - from) * std::clamp(f, 0.0f, 1.0f)); };
    };
    if (mesh.triangleCount() == 0) return error = "The model is empty", false;
    if (report) report->before = measured(mesh);
    const bool look = options.bake && hasTexture(mesh);
    const int size = look ? std::max(mesh.texture->width, mesh.texture->height) : 2048;
    Mesh laid = mesh;
    laid.texture.reset();
    bool slow = false;
    if (!layIslands(laid, size, options.cutSeconds, options.joinSeconds, error, at(0.0f, 0.9f), &slow)) {
        if (slow) error = "This model is too detailed to unwrap here. Retopologize it first: fewer polygons unwrap faster, and into cleaner islands";
        return false;
    }
    if (!options.bake) mesh.texture.reset();
    setUvsKeepingTexture(mesh, std::move(laid.uvs));
    if (look) fillBetweenIslands(mesh);
    if (report) report->after = measured(mesh);
    if (!at(0.0f, 1.0f)(1.0f)) return error = "Cancelled", false;
    return true;
}

} // namespace sf
