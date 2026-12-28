// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
#include "io/GltfIO.h"

#include "core/CornerNormals.h"
#include "core/Json.h"
#include "core/Parallel.h"
#include "core/Skeleton.h"
#include "core/TextureAtlas.h"
#include "io/TextureExport.h"

#include <glm/gtc/matrix_inverse.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/quaternion.hpp>
#include <glm/gtc/type_ptr.hpp>

#include <cmath>
#include <functional>
#include <iterator>
#include <limits>
#include <map>
#include <random>
#include <set>
#include <unordered_map>

#include <array>
#include <algorithm>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>

#define SF_GLTF_GENERATOR "openSculpt"

namespace sf {

namespace {

std::string jsonEscape(const std::string& s) {
    std::string out;
    for (char c : s) {
        if (c == '"' || c == '\\') out += '\\';
        if (static_cast<unsigned char>(c) < 0x20) continue;
        out += c;
    }
    return out;
}

struct BinWriter {
    std::vector<uint8_t> data;
    // Appends 4-byte aligned data and returns its byte offset.
    size_t append(const void* src, size_t bytes) {
        size_t offset = data.size();
        data.resize(offset + bytes);
        std::memcpy(data.data() + offset, src, bytes);
        while (data.size() % 4) data.push_back(0);
        return offset;
    }
};

void minMax(const std::vector<glm::vec3>& v, glm::vec3& lo, glm::vec3& hi) {
    lo = glm::vec3(std::numeric_limits<float>::max());
    hi = glm::vec3(std::numeric_limits<float>::lowest());
    for (const auto& p : v) {
        lo = glm::min(lo, p);
        hi = glm::max(hi, p);
    }
    if (v.empty()) lo = hi = glm::vec3(0.0f);
}

std::string vec3Json(const glm::vec3& v) {
    std::ostringstream s;
    s.precision(9);
    s << "[" << v.x << "," << v.y << "," << v.z << "]";
    return s.str();
}

// The glTF extensions of a glass Part's material: KHR_materials_transmission, _ior and _volume. The volume is written
// in the Part's own lengths: a wall of a quarter of its size (thicknessFactor) and the depth that reaches the full tint
// (attenuationDistance), so a reading viewer tints as thick as the viewport does.
std::string glassExtensionsJson(const PartGlass& g, float size) {
    std::ostringstream s;
    s.precision(9);
    s << "{\"KHR_materials_transmission\":{\"transmissionFactor\":" << g.transmission << "},\"KHR_materials_ior\":{\"ior\":" << g.ior << "}";
    if (size > 0.0f)
        s << ",\"KHR_materials_volume\":{\"thicknessFactor\":" << size * kGlassWallFraction << ",\"attenuationDistance\":"
          << g.depth * kGlassWallFraction * size << ",\"attenuationColor\":" << vec3Json(g.tint) << "}";
    s << "}";
    return s.str();
}

bool writeGlbFile(const std::string& path, std::string jsonStr, const std::vector<uint8_t>& bin, std::string& error) {
    while (jsonStr.size() % 4) jsonStr += ' ';
    const uint32_t totalLength = 12 + 8 + uint32_t(jsonStr.size()) + 8 + uint32_t(bin.size());
    std::ofstream file(std::filesystem::path(std::u8string(path.begin(), path.end())), std::ios::binary);
    if (!file) {
        error = "Cannot write " + path;
        return false;
    }
    auto u32 = [&](uint32_t v) { file.write(reinterpret_cast<const char*>(&v), 4); };
    u32(0x46546C67); // "glTF"
    u32(2);
    u32(totalLength);
    u32(uint32_t(jsonStr.size()));
    u32(0x4E4F534A); // "JSON"
    file.write(jsonStr.data(), std::streamsize(jsonStr.size()));
    u32(uint32_t(bin.size()));
    u32(0x004E4942); // "BIN\0"
    file.write(reinterpret_cast<const char*>(bin.data()), std::streamsize(bin.size()));
    if (!file) {
        error = "Write failed for " + path;
        return false;
    }
    return true;
}

} // namespace

bool saveGlb(const std::string& path, const Mesh& mesh, const std::string& name, std::string& error, int jpeg) {
    return saveGlb(path, std::vector<MeshObjectRef>{{name, &mesh}}, name, error, nullptr, jpeg);
}

bool saveGlb(const std::string& path, const std::vector<MeshObjectRef>& objects, const std::string& sceneName,
             std::string& error, const MorphAnimation* animation, int jpeg) {
    if (objects.empty()) {
        error = "Nothing to export";
        return false;
    }
    for (const auto& o : objects)
        if (!o.mesh || o.mesh->triangleCount() == 0) {
            error = "Mesh is empty";
            return false;
        }

    BinWriter bin;
    struct View {
        size_t offset, length;
        int target; // 34962 vertex data, 34963 indices, 0 none (images)
    };
    std::vector<View> views;
    std::ostringstream accessors, meshes, nodes, images, materials;
    int accessorCount = 0, textureCount = 0, materialCount = 0; // images and textures share an index
    bool anyGlass = false;

    auto addVec3 = [&](const std::vector<glm::vec3>& v, bool withMinMax) {
        size_t off = bin.append(v.data(), v.size() * sizeof(glm::vec3));
        views.push_back({off, v.size() * sizeof(glm::vec3), 34962});
        accessors << (accessorCount ? "," : "") << "{\"bufferView\":" << views.size() - 1
                  << ",\"componentType\":5126,\"count\":" << v.size() << ",\"type\":\"VEC3\"";
        if (withMinMax) {
            glm::vec3 lo, hi;
            minMax(v, lo, hi);
            accessors << ",\"min\":" << vec3Json(lo) << ",\"max\":" << vec3Json(hi);
        }
        accessors << "}";
        return accessorCount++;
    };
    auto addVec2 = [&](const std::vector<glm::vec2>& v) {
        size_t off = bin.append(v.data(), v.size() * sizeof(glm::vec2));
        views.push_back({off, v.size() * sizeof(glm::vec2), 34962});
        accessors << (accessorCount ? "," : "") << "{\"bufferView\":" << views.size() - 1
                  << ",\"componentType\":5126,\"count\":" << v.size() << ",\"type\":\"VEC2\"}";
        return accessorCount++;
    };
    auto addScalars = [&](const std::vector<float>& v, bool withMinMax) { // animation data (no buffer target)
        size_t off = bin.append(v.data(), v.size() * sizeof(float));
        views.push_back({off, v.size() * sizeof(float), 0});
        accessors << (accessorCount ? "," : "") << "{\"bufferView\":" << views.size() - 1
                  << ",\"componentType\":5126,\"count\":" << v.size() << ",\"type\":\"SCALAR\"";
        if (withMinMax && !v.empty()) {
            std::ostringstream mm;
            mm.precision(9);
            mm << ",\"min\":[" << *std::min_element(v.begin(), v.end()) << "],\"max\":["
               << *std::max_element(v.begin(), v.end()) << "]";
            accessors << mm.str();
        }
        accessors << "}";
        return accessorCount++;
    };

    // One node and one mesh per object, each with its own morph targets. A linked copy (#94, instanceOf) is a
    // node of its own, placed by its matrix, reusing the first one's mesh.
    std::vector<int> meshOf(objects.size(), -1);
    int meshCount = 0;
    auto addNode = [&](size_t oi) {
        nodes << (oi ? "," : "") << "{\"mesh\":" << meshOf[oi] << ",\"name\":\"" << jsonEscape(objects[oi].name) << "\"";
        if (objects[oi].transform != glm::mat4(1.0f)) {
            std::ostringstream m;
            m.precision(9);
            for (int i = 0; i < 16; ++i) m << (i ? "," : "") << glm::value_ptr(objects[oi].transform)[i];
            nodes << ",\"matrix\":[" << m.str() << "]";
        }
        if (const AiProvenance& ai = objects[oi].ai; !ai.empty()) // the AI provenance tag (core/AiProvenance.h): extras, as glTF allows
            nodes << ",\"extras\":{\"sculptforge_ai\":{\"provider\":\"" << jsonEscape(ai.provider) << "\",\"model\":\"" << jsonEscape(ai.model)
                  << "\",\"date\":\"" << jsonEscape(ai.date) << "\",\"app\":\"" << jsonEscape(ai.app) << "\",\"role\":\"" << jsonEscape(ai.role) << "\"}}";
        nodes << "}";
    };
    for (size_t oi = 0; oi < objects.size(); ++oi) {
        if (const int first = objects[oi].instanceOf; first >= 0 && size_t(first) < oi && meshOf[size_t(first)] >= 0) {
            meshOf[oi] = meshOf[size_t(first)];
            addNode(oi);
            continue;
        }
        meshOf[oi] = meshCount++;
        const Mesh& mesh = *objects[oi].mesh;
        const std::string& name = objects[oi].name;
        // Base shape and its normals.
        Mesh baseMesh;
        baseMesh.positions = mesh.basePositions();
        baseMesh.triangles = mesh.triangles;
        baseMesh.rebuildTopology();
        baseMesh.recomputeAllNormals();

        // glTF UVs are per vertex: a vertex is split where its corners have different UVs (seams).
        // `source[i]` is the mesh vertex of glTF vertex i; meshes without UVs are written as they are.
        // The same goes for its normals, when it has some of its own at a corner (MeshObjectRef::shading).
        const bool uvs = hasCornerUvs(mesh);
        std::vector<glm::vec3> corners, shades;
        if (objects[oi].shading) corners = objects[oi].shading->onto(baseMesh);
        const bool splits = uvs || !corners.empty();
        std::vector<uint32_t> source;
        std::vector<glm::vec2> texcoords;
        std::vector<glm::uvec3> triangles;
        if (splits) {
            // Mesh vertex v keeps glTF index v (so an import, which welds by first occurrence, restores the order); the
            // copies the seams need come after. A vertex no triangle uses keeps its slot with UV 0,0.
            const uint32_t nv = mesh.vertexCount();
            std::vector<uint32_t> head(nv, ~0u), next(nv, ~0u); // glTF vertices of each mesh vertex
            std::vector<bool> used(nv, false);
            source.resize(nv);
            for (uint32_t v = 0; v < nv; ++v) source[v] = v;
            texcoords.assign(nv, glm::vec2(0.0f));
            if (!corners.empty()) shades = baseMesh.normals;
            triangles.resize(mesh.triangleCount());
            for (size_t t = 0; t < mesh.triangleCount(); ++t)
                for (int c = 0; c < 3; ++c) {
                    const uint32_t v = mesh.triangles[t][c];
                    const glm::vec2 uv = uvs ? glm::vec2(mesh.uvs[t * 3 + size_t(c)].x, 1.0f - mesh.uvs[t * 3 + size_t(c)].y) : glm::vec2(0.0f); // glTF: V down
                    const glm::vec3* shade = corners.empty() ? nullptr : &corners[t * 3 + size_t(c)];
                    uint32_t i = head[v];
                    while (i != ~0u && (texcoords[i] != uv || (shade && glm::dot(shades[i], *shade) < 0.99999f))) i = next[i];
                    if (i == ~0u) {
                        if (!used[v]) {
                            i = v;
                            used[v] = true;
                            texcoords[i] = uv;
                            if (shade) shades[i] = *shade;
                        } else {
                            i = uint32_t(source.size());
                            source.push_back(v);
                            texcoords.push_back(uv);
                            if (shade) shades.push_back(*shade);
                            next.push_back(~0u);
                        }
                        next[i] = head[v];
                        head[v] = i;
                    }
                    triangles[t][c] = i;
                }
        }
        auto split = [&](const std::vector<glm::vec3>& v) {
            std::vector<glm::vec3> out;
            out.reserve(source.size());
            for (uint32_t i : source) out.push_back(v[i]);
            return out;
        };

        int posAcc = addVec3(splits ? split(baseMesh.positions) : baseMesh.positions, true);
        int nrmAcc = addVec3(!corners.empty() ? shades : splits ? split(baseMesh.normals) : baseMesh.normals, false);
        // (a texture that ignores the vertex colours, PaintTexture::ignoreVertexColor, leaves COLOR_0 out too: it would multiply)
        const bool colors = mesh.hasColors() && mesh.colors.size() == mesh.vertexCount() && !(hasTexture(mesh) && mesh.texture->ignoreVertexColor);
        int colorAcc = colors ? addVec3(splits ? split(mesh.colors) : mesh.colors, false) : -1; // vertex paint as COLOR_0 (linear)
        int uvAcc = uvs ? addVec2(texcoords) : -1;

        const std::vector<glm::uvec3>& tris = splits ? triangles : mesh.triangles;
        size_t idxOff = bin.append(tris.data(), tris.size() * sizeof(glm::uvec3));
        views.push_back({idxOff, tris.size() * sizeof(glm::uvec3), 34963});
        accessors << ",{\"bufferView\":" << views.size() - 1 << ",\"componentType\":5125,\"count\":"
                  << tris.size() * 3 << ",\"type\":\"SCALAR\"}";
        int idxAcc = accessorCount++;

        std::vector<int> targetAccs;
        for (const auto& l : mesh.layers) targetAccs.push_back(addVec3(splits ? split(l.delta) : l.delta, true));

        // The texture (core/Texture.h) embedded as PNGs: one image and texture per map. With material channels
        // (core/TextureChannels.h) the material gets the glTF metal-rough slots: occlusion / roughness / metallic
        // packed in one image, the normal map, emission, and opacity in the base colour's alpha.
        int material = -1;
        std::vector<uint8_t> png;
        auto addImage = [&](const std::vector<uint8_t>& bytes, const std::string& suffix) {
            const size_t off = bin.append(bytes.data(), bytes.size());
            views.push_back({off, bytes.size(), 0});
            const int index = textureCount++;
            images << (index ? "," : "") << "{\"bufferView\":" << views.size() - 1 << ",\"mimeType\":\"image/" << (jpeg > 0 ? "jpeg" : "png") << "\",\"name\":\""
                   << jsonEscape(name) << "_" << suffix << "\"}";
            return index;
        };
        if (encodeTexturePng(mesh, png, jpeg)) {
            const int color = addImage(png, "color");
            std::vector<PbrPng> pbr;
            if (!encodePbrPngs(mesh, true, std::string(), pbr, jpeg)) {
                error = "Cannot encode the material maps of " + name;
                return false;
            }
            material = materialCount++;
            materials << (material ? "," : "") << "{\"name\":\"" << jsonEscape(name) << "\",\"pbrMetallicRoughness\":{"
                      << "\"baseColorTexture\":{\"index\":" << color << "}";
            const PbrPng* orm = findPbrPng(pbr, "orm");
            int ormTex = -1;
            if (orm) {
                ormTex = addImage(orm->png, "occlusionRoughnessMetallic");
                materials << ",\"metallicRoughnessTexture\":{\"index\":" << ormTex << "},\"metallicFactor\":1,\"roughnessFactor\":1}";
            } else {
                materials << ",\"metallicFactor\":0,\"roughnessFactor\":0.65}";
            }
            if (orm && channelEnabled(*mesh.texture, Channel::AO)) materials << ",\"occlusionTexture\":{\"index\":" << ormTex << "}";
            if (const PbrPng* n = findPbrPng(pbr, "normal")) materials << ",\"normalTexture\":{\"index\":" << addImage(n->png, "normal") << "}";
            if (const PbrPng* e = findPbrPng(pbr, "emissive"))
                materials << ",\"emissiveTexture\":{\"index\":" << addImage(e->png, "emissive") << "},\"emissiveFactor\":[1,1,1]";
            if (jpeg <= 0 && hasPbrTexture(mesh) && channelEnabled(*mesh.texture, Channel::Opacity)) materials << ",\"alphaMode\":\"BLEND\"";
            if (objects[oi].glass.active()) {
                const AABB b = mesh.bounds();
                materials << ",\"extensions\":" << glassExtensionsJson(objects[oi].glass, b.valid() ? glm::length(b.max - b.min) : 0.0f);
                anyGlass = true;
            }
            if (objects[oi].twoSided) materials << ",\"doubleSided\":true";
            materials << "}";
        } else if (objects[oi].glass.active()) { // a glass Part without a texture still gets its material
            const AABB b = mesh.bounds();
            material = materialCount++;
            materials << (material ? "," : "") << "{\"name\":\"" << jsonEscape(name)
                      << "\",\"pbrMetallicRoughness\":{\"baseColorFactor\":[1,1,1,1],\"metallicFactor\":0,\"roughnessFactor\":0.05},\"extensions\":"
                      << glassExtensionsJson(objects[oi].glass, b.valid() ? glm::length(b.max - b.min) : 0.0f) << "}";
            anyGlass = true;
        } else if (objects[oi].twoSided) {
            material = materialCount++;
            materials << (material ? "," : "") << "{\"name\":\"" << jsonEscape(name)
                      << "\",\"pbrMetallicRoughness\":{\"baseColorFactor\":[1,1,1,1],\"metallicFactor\":0,\"roughnessFactor\":0.65},\"doubleSided\":true}";
        }

        addNode(oi);
        std::ostringstream& json = meshes; // this object's entry in "meshes"
        json << (meshOf[oi] ? "," : "") << "{\"name\":\"" << jsonEscape(name) << "\",\"primitives\":[{\"attributes\":{\"POSITION\":"
             << posAcc << ",\"NORMAL\":" << nrmAcc;
        if (colors) json << ",\"COLOR_0\":" << colorAcc;
        if (uvs) json << ",\"TEXCOORD_0\":" << uvAcc;
        json << "},\"indices\":" << idxAcc << ",\"mode\":4";
        if (material >= 0) json << ",\"material\":" << material;
        if (!mesh.layers.empty()) {
            json << ",\"targets\":[";
            for (size_t i = 0; i < targetAccs.size(); ++i) json << (i ? "," : "") << "{\"POSITION\":" << targetAccs[i] << "}";
            json << "]";
        }
        json << "}]";
        if (!mesh.layers.empty()) {
            json << ",\"weights\":[";
            for (size_t i = 0; i < mesh.layers.size(); ++i) json << (i ? "," : "") << mesh.layers[i].weight;
            json << "],\"extras\":{\"targetNames\":[";
            for (size_t i = 0; i < mesh.layers.size(); ++i)
                json << (i ? "," : "") << "\"" << jsonEscape(mesh.layers[i].name) << "\"";
            json << "]}";
        }
        json << "}";
    }

    // The animation: one sampler per object with layers the animation names, keying all of its targets.
    std::ostringstream samplers, channels;
    int animated = 0;
    if (animation && !animation->empty()) {
        int input = -1;
        for (size_t oi = 0; oi < objects.size(); ++oi) {
            const Mesh& mesh = *objects[oi].mesh;
            std::vector<int> channelOf;
            bool any = false;
            for (const auto& l : mesh.layers) {
                channelOf.push_back(animation->channel(l.name));
                any |= channelOf.back() >= 0;
            }
            if (!any) continue;
            if (input < 0) input = addScalars(animation->times, true);
            std::vector<float> out;
            out.reserve(animation->times.size() * channelOf.size());
            for (size_t k = 0; k < animation->times.size(); ++k)
                for (int c : channelOf) out.push_back(c >= 0 ? animation->value(k, size_t(c)) : 0.0f);
            const int output = addScalars(out, false);
            samplers << (animated ? "," : "") << "{\"input\":" << input << ",\"output\":" << output
                     << ",\"interpolation\":\"LINEAR\"}";
            channels << (animated ? "," : "") << "{\"sampler\":" << animated << ",\"target\":{\"node\":" << oi
                     << ",\"path\":\"weights\"}}";
            ++animated;
        }
    }

    std::ostringstream json;
    json << "{\"asset\":{\"version\":\"2.0\",\"generator\":\"" SF_GLTF_GENERATOR "\"}";
    if (anyGlass) // (used, not required: a viewer without them shows the Part as an opaque base)
        json << ",\"extensionsUsed\":[\"KHR_materials_ior\",\"KHR_materials_transmission\",\"KHR_materials_volume\"]";
    json << ",\"scene\":0,\"scenes\":[{";
    if (objects.size() > 1) json << "\"name\":\"" << jsonEscape(sceneName) << "\",";
    json << "\"nodes\":[";
    for (size_t i = 0; i < objects.size(); ++i) json << (i ? "," : "") << i;
    json << "]}],\"nodes\":[" << nodes.str() << "],\"meshes\":[" << meshes.str() << "],\"accessors\":["
         << accessors.str() << "],\"bufferViews\":[";
    for (size_t i = 0; i < views.size(); ++i) {
        json << (i ? "," : "") << "{\"buffer\":0,\"byteOffset\":" << views[i].offset << ",\"byteLength\":" << views[i].length;
        if (views[i].target) json << ",\"target\":" << views[i].target;
        json << "}";
    }
    json << "],\"buffers\":[{\"byteLength\":" << bin.data.size() << "}]";
    if (textureCount) {
        json << ",\"images\":[" << images.str() << "],\"samplers\":[{\"magFilter\":9729,\"minFilter\":9987,"
             << "\"wrapS\":10497,\"wrapT\":10497}],\"textures\":[";
        for (int i = 0; i < textureCount; ++i) json << (i ? "," : "") << "{\"sampler\":0,\"source\":" << i << "}";
        json << "]";
    }
    if (materialCount) json << ",\"materials\":[" << materials.str() << "]";
    if (animated)
        json << ",\"animations\":[{\"name\":\"" << jsonEscape(animation->name) << "\",\"samplers\":[" << samplers.str()
             << "],\"channels\":[" << channels.str() << "]}]";
    json << "}";

    return writeGlbFile(path, json.str(), bin.data, error);
}

bool saveSplatGlb(const std::string& path, const SplatCloud& c, std::string& error) {
    if (c.empty()) {
        error = "There are no splats to export";
        return false;
    }
    if (std::string v = c.validate(); !v.empty()) {
        error = v;
        return false;
    }
    BinWriter bin;
    std::ostringstream accessors, views;
    int count = 0;
    auto add = [&](const std::vector<float>& data, const char* type, bool withMinMax, const std::vector<glm::vec3>* v3) {
        const size_t off = bin.append(data.data(), data.size() * sizeof(float));
        views << (count ? "," : "") << "{\"buffer\":0,\"byteOffset\":" << off << ",\"byteLength\":"
              << data.size() * sizeof(float) << ",\"target\":34962}";
        accessors << (count ? "," : "") << "{\"bufferView\":" << count << ",\"componentType\":5126,\"count\":" << c.size()
                  << ",\"type\":\"" << type << "\"";
        if (withMinMax && v3) {
            glm::vec3 lo, hi;
            minMax(*v3, lo, hi);
            accessors << ",\"min\":" << vec3Json(lo) << ",\"max\":" << vec3Json(hi);
        }
        accessors << "}";
        return count++;
    };
    auto flat3 = [](const std::vector<glm::vec3>& v) {
        std::vector<float> f;
        f.reserve(v.size() * 3);
        for (const auto& x : v) f.insert(f.end(), {x.x, x.y, x.z});
        return f;
    };
    const size_t K = size_t(c.shCount());
    std::vector<float> rot, color, sh0;
    for (size_t i = 0; i < c.size(); ++i) {
        const glm::quat& q = c.rotations[i];
        rot.insert(rot.end(), {q.x, q.y, q.z, q.w});
        const glm::vec3 rgb = glm::clamp(c.color(i), glm::vec3(0.0f), glm::vec3(1.0f));
        color.insert(color.end(), {rgb.x, rgb.y, rgb.z, c.opacities[i]});
        sh0.insert(sh0.end(), {c.sh[i * K].x, c.sh[i * K].y, c.sh[i * K].z});
    }
    std::ostringstream attrs;
    const std::string prefix = "\"KHR_gaussian_splatting:";
    attrs << "\"POSITION\":" << add(flat3(c.positions), "VEC3", true, &c.positions);
    attrs << ",\"COLOR_0\":" << add(color, "VEC4", false, nullptr);
    attrs << "," << prefix << "ROTATION\":" << add(rot, "VEC4", false, nullptr);
    attrs << "," << prefix << "SCALE\":" << add(flat3(c.scales), "VEC3", false, nullptr);
    attrs << "," << prefix << "OPACITY\":" << add(c.opacities, "SCALAR", false, nullptr);
    attrs << "," << prefix << "SH_DEGREE_0_COEF_0\":" << add(sh0, "VEC3", false, nullptr);
    for (size_t k = 1; k < K; ++k) {
        const int d = int(std::sqrt(double(k)) + 1e-9), m = int(k) - d * d;
        std::vector<float> coef;
        coef.reserve(c.size() * 3);
        for (size_t i = 0; i < c.size(); ++i) coef.insert(coef.end(), {c.sh[i * K + k].x, c.sh[i * K + k].y, c.sh[i * K + k].z});
        attrs << "," << prefix << "SH_DEGREE_" << d << "_COEF_" << m << "\":" << add(coef, "VEC3", false, nullptr);
    }

    std::ostringstream json;
    json.precision(9);
    json << "{\"asset\":{\"version\":\"2.0\",\"generator\":\"" SF_GLTF_GENERATOR "\"},\"extensionsUsed\":[\"KHR_gaussian_splatting\"],"
         << "\"scene\":0,\"scenes\":[{\"nodes\":[0]}],\"nodes\":[{\"mesh\":0,\"name\":\"" << jsonEscape(c.name) << "\"";
    if (c.transform != glm::mat4(1.0f)) {
        json << ",\"matrix\":[";
        for (int i = 0; i < 16; ++i) json << (i ? "," : "") << glm::value_ptr(c.transform)[i];
        json << "]";
    }
    json << "}],\"meshes\":[{\"name\":\"" << jsonEscape(c.name) << "\",\"primitives\":[{\"mode\":0,\"attributes\":{"
         << attrs.str() << "},\"extensions\":{\"KHR_gaussian_splatting\":{\"kernel\":\"ellipse\","
         << "\"colorSpace\":\"srgb_rec709_display\",\"projection\":\"perspective\",\"sortingMethod\":\"cameraDistance\"}}}]}],"
         << "\"accessors\":[" << accessors.str() << "],\"bufferViews\":[" << views.str() << "],\"buffers\":[{\"byteLength\":"
         << bin.data.size() << "}]}";
    return writeGlbFile(path, json.str(), bin.data, error);
}

namespace {

// Limits for files from outside. Real data is also bounded by the bytes actually present; these caps cover what a
// small file can make us allocate anyway (zero-filled accessors, instanced meshes, morph targets, repeated buffers).
constexpr uint64_t kMaxJsonInteger = uint64_t(1) << 53;      // doubles hold whole numbers exactly up to here
constexpr size_t kMaxZeroFilledElements = size_t(1) << 24;   // one accessor without a bufferView
constexpr size_t kMaxZeroFilledTotal = size_t(1) << 26;      // all of them together
constexpr size_t kMaxImportVertices = size_t(1) << 27;       // positions gathered over the whole file
constexpr size_t kMaxImportTriangles = size_t(1) << 28;
constexpr size_t kMaxMorphTargets = 4096;
constexpr size_t kMaxMorphDeltas = size_t(1) << 28;          // targets x vertices
constexpr size_t kMaxBuffers = 4096;
constexpr uint64_t kMaxBufferBytes = uint64_t(1) << 32;      // all buffers together
constexpr size_t kMaxImageFileBytes = size_t(1) << 28;       // one embedded or external image file
constexpr int kMaxImageSide = 8192;
constexpr float kMaxCoordinate = 1.0e12f;                    // a position or morph delta beyond this (or NaN) is refused
constexpr uint64_t kMaxImagePixels = uint64_t(1) << 26;      // all decoded base colour images together

// A JSON value as a whole number in [0, max]: false when it is missing, not a number, negative, fractional,
// non-finite or larger than max (casting such doubles to an integer is undefined behaviour).
bool wholeNumber(const Json& v, uint64_t max, size_t& out) {
    if (!v.isNumber()) return false;
    const double d = v.asNumber();
    if (!(d >= 0.0) || d > double(std::min<uint64_t>(max, kMaxJsonInteger)) || d != std::floor(d)) return false;
    out = size_t(d);
    return true;
}

// Like wholeNumber, but a missing value is `fallback` (an invalid present value is still an error).
bool optionalWhole(const Json& v, uint64_t max, size_t fallback, size_t& out) {
    if (v.isNull()) {
        out = fallback;
        return true;
    }
    return wholeNumber(v, max, out);
}

// An object index (accessor, node, mesh...) or -1 when the value is not a valid one.
int jsonIndex(const Json& v) {
    size_t i;
    return wholeNumber(v, uint64_t(std::numeric_limits<int>::max()), i) ? int(i) : -1;
}

// A small enum-like integer (componentType, mode) or -1.
int jsonEnum(const Json& v) { return jsonIndex(v); }

// Doubles outside float range are clamped (the plain conversion is undefined); inf and NaN pass through.
float toFloat(double d) {
    if (std::isfinite(d)) d = std::clamp(d, -double(std::numeric_limits<float>::max()), double(std::numeric_limits<float>::max()));
    return float(d);
}

std::vector<uint8_t> base64Decode(const std::string& in) {
    static const auto table = [] {
        std::array<int, 256> t;
        t.fill(-1);
        const char* chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < 64; ++i) t[uint8_t(chars[i])] = i;
        return t;
    }();
    std::vector<uint8_t> out;
    out.reserve(in.size() / 4 * 3 + 3);
    // Only the last 14 bits matter (8 being emitted plus up to 6 pending), so the accumulator stays bounded.
    uint32_t val = 0;
    int bits = -8;
    for (unsigned char c : in) {
        if (table[c] < 0) continue;
        val = ((val << 6) | uint32_t(table[c])) & 0xFFFFFu;
        bits += 6;
        if (bits >= 0) {
            out.push_back(uint8_t((val >> bits) & 0xff));
            bits -= 8;
        }
    }
    return out;
}

bool readFile(const std::filesystem::path& p, std::vector<uint8_t>& out) {
    std::ifstream f(p, std::ios::binary);
    if (!f) return false;
    out.assign(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
    return true;
}

// True when `count` elements of `element` bytes, `stride` apart, fit in `available` bytes (no overflow).
bool elementsFit(size_t count, size_t stride, size_t element, size_t available) {
    if (count == 0) return true;
    if (element > available) return false;
    if (stride == 0) return true;
    return count - 1 <= (available - element) / stride;
}

struct GltfReader {
    Json doc;
    std::vector<std::vector<uint8_t>> buffers;
    std::string error;
    size_t zeroFilled = 0; // elements handed out for accessors without a bufferView

    // Reads accessor `index` as floats (VEC3) or indices (SCALAR); returns false on unsupported layouts.
    bool readVec3(int index, std::vector<glm::vec3>& out) {
        const Json* acc;
        size_t count;
        if (!accessor(index, acc, count)) return false;
        if ((*acc)["type"].asString() != "VEC3" || jsonEnum((*acc)["componentType"]) != 5126) {
            error = "Only float VEC3 positions are supported";
            return false;
        }
        if ((*acc)["bufferView"].isNull()) { // all zeros (sparse not supported)
            if (!zeroFill(count)) return false;
            out.assign(count, glm::vec3(0.0f));
            return true;
        }
        const uint8_t* base;
        size_t stride;
        if (!view(*acc, count, 12, base, stride)) return false;
        out.assign(count, glm::vec3(0.0f));
        for (size_t i = 0; i < count; ++i) {
            std::memcpy(&out[i], base + i * stride, 12);
            // (NaN, infinity or absurd sizes would reach every brush and remesh: a generated or hostile file is refused)
            if (!(std::abs(out[i].x) <= kMaxCoordinate && std::abs(out[i].y) <= kMaxCoordinate && std::abs(out[i].z) <= kMaxCoordinate)) {
                error = "The model has a position that is not a usable number";
                return false;
            }
        }
        return true;
    }

    // Reads `components` values per element as floats, decoding normalized integers.
    bool readFloats(int index, int components, std::vector<float>& out) {
        const Json* acc;
        size_t count;
        if (!accessor(index, acc, count)) return false;
        static const std::map<std::string, int> typeComponents = {{"SCALAR", 1}, {"VEC2", 2}, {"VEC3", 3}, {"VEC4", 4}, {"MAT4", 16}};
        auto tc = typeComponents.find((*acc)["type"].asString());
        if (tc == typeComponents.end() || tc->second != components) return fail("Unexpected accessor type");
        const int type = jsonEnum((*acc)["componentType"]);
        const size_t size = type == 5126 ? 4 : (type == 5122 || type == 5123) ? 2 : (type == 5120 || type == 5121) ? 1 : 0;
        if (!size) return fail("Unsupported accessor component type");
        const bool normalized = (*acc)["normalized"].asBool(false);
        if ((*acc)["bufferView"].isNull()) {
            if (!zeroFill(count)) return false;
            out.assign(count * size_t(components), 0.0f);
            return true;
        }
        const uint8_t* base;
        size_t stride;
        const size_t element = size * size_t(components);
        if (!view(*acc, count, element, base, stride)) return false;
        out.assign(count * size_t(components), 0.0f);
        for (size_t i = 0; i < count; ++i)
            for (int c = 0; c < components; ++c) {
                const uint8_t* p = base + i * stride + size_t(c) * size;
                float v = 0.0f;
                switch (type) {
                case 5126: std::memcpy(&v, p, 4); break;
                case 5120: v = normalized ? std::max(float(int8_t(p[0])) / 127.0f, -1.0f) : float(int8_t(p[0])); break;
                case 5121: v = normalized ? float(p[0]) / 255.0f : float(p[0]); break;
                case 5122: {
                    int16_t x;
                    std::memcpy(&x, p, 2);
                    v = normalized ? std::max(float(x) / 32767.0f, -1.0f) : float(x);
                    break;
                }
                default: {
                    uint16_t x;
                    std::memcpy(&x, p, 2);
                    v = normalized ? float(x) / 65535.0f : float(x);
                }
                }
                out[i * size_t(components) + size_t(c)] = v;
            }
        return true;
    }

    bool readIndices(int index, std::vector<uint32_t>& out) {
        const Json* acc;
        size_t count;
        if (!accessor(index, acc, count)) return false;
        const int type = jsonEnum((*acc)["componentType"]);
        const size_t size = type == 5125 ? 4 : type == 5123 ? 2 : type == 5121 ? 1 : 0;
        if (!size) return fail("Unsupported index type");
        if ((*acc)["bufferView"].isNull()) { // glTF 2.0: an accessor without a bufferView is all zeros
            if (!zeroFill(count)) return false;
            out.assign(count, 0);
            return true;
        }
        const uint8_t* base;
        size_t stride;
        if (!view(*acc, count, size, base, stride)) return false;
        out.resize(count);
        for (size_t i = 0; i < count; ++i) {
            const uint8_t* p = base + i * stride;
            out[i] = size == 4 ? uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 | uint32_t(p[3]) << 24
                     : size == 2 ? uint32_t(p[0]) | uint32_t(p[1]) << 8
                                 : uint32_t(p[0]);
        }
        return true;
    }

    // Looks up accessor `index` and its element count; nothing is allocated here.
    bool accessor(int index, const Json*& acc, size_t& count) {
        if (index < 0 || size_t(index) >= doc["accessors"].size()) return fail("Accessor index out of range");
        acc = &doc["accessors"][size_t(index)];
        if (!acc->isObject()) return fail("Accessor is not an object");
        if (!wholeNumber((*acc)["count"], kMaxJsonInteger, count)) return fail("Invalid accessor count");
        return true;
    }

    // Accounts for an accessor without a bufferView (zero-filled), refusing absurd sizes before allocating.
    bool zeroFill(size_t count) {
        if (count > kMaxZeroFilledElements || count > kMaxZeroFilledTotal - zeroFilled)
            return fail("Accessor without data is too large");
        zeroFilled += count;
        return true;
    }

    // Resolves the accessor's bytes and checks all `count` elements lie inside its buffer view and buffer.
    bool view(const Json& acc, size_t count, size_t elementSize, const uint8_t*& base, size_t& stride) {
        const int bvIndex = jsonIndex(acc["bufferView"]);
        if (bvIndex < 0 || size_t(bvIndex) >= doc["bufferViews"].size()) return fail("Buffer view index out of range");
        const Json& bv = doc["bufferViews"][size_t(bvIndex)];
        size_t buf, viewOffset, viewLength, accOffset;
        if (!wholeNumber(bv["buffer"], kMaxJsonInteger, buf) || buf >= buffers.size()) return fail("Missing buffer");
        if (!optionalWhole(bv["byteOffset"], kMaxJsonInteger, 0, viewOffset) ||
            !wholeNumber(bv["byteLength"], kMaxJsonInteger, viewLength) ||
            !optionalWhole(acc["byteOffset"], kMaxJsonInteger, 0, accOffset))
            return fail("Invalid buffer view offset or length");
        const size_t bufSize = buffers[buf].size();
        if (viewLength > bufSize || viewOffset > bufSize - viewLength || accOffset > viewLength)
            return fail("Buffer view out of range");
        if (bv["byteStride"].isNull()) {
            stride = elementSize;
        } else if (!wholeNumber(bv["byteStride"], 252, stride) || stride < elementSize) {
            return fail("Invalid buffer view stride");
        }
        if (!elementsFit(count, stride, elementSize, viewLength - accOffset)) return fail("Accessor out of range");
        base = buffers[buf].data() + viewOffset + accOffset;
        return true;
    }

    bool fail(const std::string& msg) {
        if (error.empty()) error = msg;
        return false;
    }

    // --- Base colour (pbrMetallicRoughness.baseColorFactor / baseColorTexture) ---
    // A texture problem never fails the import: the model loads without it (a refused image is just not used).
    std::filesystem::path modelFolder; // external images are read from here and nowhere else
    struct BaseColor {
        glm::vec3 factor{1.0f};
        int image = -1; // index into "images", -1 = none
    };
    std::map<int, std::shared_ptr<const Image>> decoded; // image index -> pixels (null = refused)
    uint64_t decodedPixels = 0;
    // The other maps of a material are read once each, into the texture's channels, and count on their own: they can never
    // cost another object its colour.
    uint64_t mapPixels = 0;
    std::map<int, std::shared_ptr<PaintTexture>> looks; // material index -> its texture (null = it has none)

    // The image a material's texture slot reads with TEXCOORD_0, -1 = none.
    int slotImage(const Json& tex) const {
        size_t texCoord = 0;
        if (!tex.isObject() || !optionalWhole(tex["texCoord"], 1024, 0, texCoord) || texCoord != 0) return -1; // only the first UV set
        const int ti = jsonIndex(tex["index"]);
        if (ti < 0 || size_t(ti) >= doc["textures"].size()) return -1;
        const int source = jsonIndex(doc["textures"][size_t(ti)]["source"]);
        return source >= 0 && size_t(source) < doc["images"].size() ? source : -1;
    }

    static float factor(const Json& j, float fallback, float most = 1.0f) {
        const double d = j.asNumber(fallback);
        return std::isfinite(d) ? float(std::clamp(d, 0.0, double(most))) : fallback;
    }

    // Material `index`'s base colour factor (linear, 0..1) and the image its baseColorTexture reads.
    BaseColor baseColor(int index) const {
        BaseColor bc;
        if (index < 0 || size_t(index) >= doc["materials"].size()) return bc;
        const Json& pbr = doc["materials"][size_t(index)]["pbrMetallicRoughness"];
        const Json& f = pbr["baseColorFactor"];
        if (f.isArray() && f.size() == 4)
            for (size_t c = 0; c < 3; ++c) bc.factor[int(c)] = factor(f[c], 1.0f);
        bc.image = slotImage(pbr["baseColorTexture"]);
        return bc;
    }

    // What material `index` shows, as one texture: its colour, and its other maps as material channels
    // (core/TextureChannels.h). Null when it has no picture that can be read. Materials are read once, so objects that
    // share one share its texture.
    std::shared_ptr<PaintTexture> look(int index);

    // The bytes of image `index`: a buffer view, a base64 data: URI, or a file inside the model's folder.
    bool imageBytes(int index, std::vector<uint8_t>& owned, const uint8_t*& bytes, size_t& size) const {
        const Json& img = doc["images"][size_t(index)];
        if (!img.isObject()) return false;
        const int bvIndex = jsonIndex(img["bufferView"]);
        if (bvIndex >= 0) {
            if (size_t(bvIndex) >= doc["bufferViews"].size()) return false;
            const Json& bv = doc["bufferViews"][size_t(bvIndex)];
            size_t buf, offset, length;
            if (!wholeNumber(bv["buffer"], kMaxJsonInteger, buf) || buf >= buffers.size() ||
                !optionalWhole(bv["byteOffset"], kMaxJsonInteger, 0, offset) ||
                !wholeNumber(bv["byteLength"], kMaxJsonInteger, length))
                return false;
            const size_t bufSize = buffers[buf].size();
            if (length > bufSize || offset > bufSize - length) return false;
            bytes = buffers[buf].data() + offset;
            size = length;
            return true;
        }
        const std::string& uri = img["uri"].asString();
        if (uri.rfind("data:", 0) == 0) {
            const size_t comma = uri.find(',');
            if (comma == std::string::npos || uri.substr(0, comma).find(";base64") == std::string::npos) return false;
            if (uri.size() - comma > kMaxImageFileBytes / 3 * 4 + 8) return false;
            owned = base64Decode(uri.substr(comma + 1));
            bytes = owned.data();
            size = owned.size();
            return true;
        }
        if (uri.empty() || modelFolder.empty()) return false;
        // File names are percent-encoded; decode first so the checks see what will be opened.
        std::string name;
        for (size_t i = 0; i < uri.size(); ++i) {
            if (uri[i] == '%' && i + 2 < uri.size() && std::isxdigit(uint8_t(uri[i + 1])) && std::isxdigit(uint8_t(uri[i + 2]))) {
                name += char(std::stoi(uri.substr(i + 1, 2), nullptr, 16));
                i += 2;
            } else {
                name += uri[i];
            }
        }
        if (name.empty() || name.find('\0') != std::string::npos || name.find("..") != std::string::npos ||
            name.find(':') != std::string::npos || name.find('\\') != std::string::npos)
            return false;
        const std::filesystem::path rel(std::u8string(name.begin(), name.end()));
        if (rel.is_absolute() || rel.has_root_name() || rel.has_root_directory()) return false;
        // A link must not lead out of the folder either.
        std::error_code ec;
        const std::filesystem::path full = std::filesystem::weakly_canonical(modelFolder / rel, ec);
        const std::filesystem::path root = std::filesystem::weakly_canonical(modelFolder, ec);
        if (ec) return false;
        auto inside = full.begin();
        for (auto it = root.begin(); it != root.end(); ++it, ++inside)
            if (inside == full.end() || *inside != *it) return false;
        if (!std::filesystem::is_regular_file(full, ec)) return false;
        const uintmax_t fileSize = std::filesystem::file_size(full, ec);
        if (ec || fileSize > kMaxImageFileBytes) return false;
        if (!readFile(full, owned)) return false;
        bytes = owned.data();
        size = owned.size();
        return true;
    }

    // Image `index` decoded (PNG or JPEG only, within what `spent` leaves of the pixel limit), or null.
    std::shared_ptr<const Image> decode(int index, uint64_t& spent) const {
        std::shared_ptr<const Image> result;
        std::vector<uint8_t> owned;
        const uint8_t* bytes = nullptr;
        size_t size = 0;
        int w = 0, h = 0;
        // The header's size is checked before anything is decoded (a few bytes can claim a huge picture).
        if (imageBytes(index, owned, bytes, size) && size > 0 && size <= kMaxImageFileBytes && Image::dimensions(bytes, size, w, h) &&
            w > 0 && h > 0 && w <= kMaxImageSide && h <= kMaxImageSide && uint64_t(w) * uint64_t(h) <= kMaxImagePixels - std::min(spent, kMaxImagePixels)) {
            auto img = std::make_shared<Image>();
            std::string e;
            if (Image::decode(bytes, size, *img, e) && img->width == w && img->height == h) {
                spent += uint64_t(w) * uint64_t(h);
                result = img;
            }
        }
        return result;
    }

    // A base colour image: decoded once per image.
    std::shared_ptr<const Image> image(int index) {
        const auto found = decoded.find(index);
        if (found != decoded.end()) return found->second;
        return decoded[index] = decode(index, decodedPixels);
    }
};

glm::mat4 nodeMatrix(const Json& node) {
    if (node["matrix"].size() == 16) {
        glm::mat4 m;
        for (int i = 0; i < 16; ++i) glm::value_ptr(m)[i] = toFloat(node["matrix"][size_t(i)].asNumber());
        return m;
    }
    auto f = [](const Json& a, size_t i) { return toFloat(a[i].asNumber()); };
    glm::mat4 m(1.0f);
    const Json& t = node["translation"];
    if (t.size() == 3) m = glm::translate(m, glm::vec3(f(t, 0), f(t, 1), f(t, 2)));
    const Json& r = node["rotation"];
    if (r.size() == 4) m *= glm::mat4_cast(glm::quat(f(r, 3), f(r, 0), f(r, 1), f(r, 2)));
    const Json& s = node["scale"];
    if (s.size() == 3) m = glm::scale(m, glm::vec3(f(s, 0), f(s, 1), f(s, 2)));
    return m;
}

} // namespace

namespace {

// Triangles gathered for one object (a node with a mesh, or the whole file when merging).
struct GltfObject {
    std::string name;
    Mesh m;
    std::vector<std::vector<glm::vec3>> targetDeltas;
    std::vector<std::string> targetNames;
    std::vector<float> targetWeights;
    bool targetsConsistent = true;
    bool uvs = false; // some primitive had TEXCOORD_0
    bool twoSided = false;
    std::vector<glm::vec3> normals; // per triangle corner, when they are asked for (none: no length)
    std::shared_ptr<const Skeleton> skeleton; // its node's skin, and each point's joints (all of its primitives, or none)
    SkinWeights skin;
    bool skinned = false;
    // The material of each primitive. Where any of them has a texture (and the primitive UVs) the Part gets one, of all of
    // them; where none has, their colour factors become vertex colour.
    struct Slot {
        size_t firstVertex, endVertex, firstTriangle, endTriangle;
        int material;
        std::shared_ptr<PaintTexture> look;
        glm::vec3 factor;
    };
    std::vector<Slot> slots;
    bool glassSeen = false;  // a material with KHR_materials_transmission was read (the first one counts)
    PartGlass glass;
    double attenuationDistance = std::numeric_limits<double>::infinity(); // KHR_materials_volume
};

// A glTF skin (core/Skeleton.h): its joints in the space the file shows the mesh in, and what puts the mesh's points there.
struct GltfSkin {
    std::shared_ptr<const Skeleton> skeleton; // null: not usable, the mesh comes in as a plain one
    std::vector<int> joint;                   // JOINTS_n value -> the skeleton's joint (parents first there)
    glm::mat4 place{1.0f};
};

bool usableMatrix(const glm::mat4& m) {
    for (int c = 0; c < 4; ++c)
        if (!std::isfinite(m[c].x + m[c].y + m[c].z + m[c].w)) return false;
    return std::abs(double(glm::determinant(glm::dmat4(m)))) > 1e-30;
}

// glTF places a skinned mesh by its joints and never by its own node: a point is shown at joint * inverseBind * point. The
// Part's space is where the root joint puts it, so the bind pose stands where the file shows it, and `restPose` turns the
// joints the file has turned since. Files are untrusted: a skin that doesn't add up is left out, not refused.
GltfSkin readSkin(GltfReader& r, size_t index, const std::vector<int>& parentOf, uint64_t figureBase) {
    constexpr size_t kMaxChain = 256; // (the node walk refuses files far less deep)
    GltfSkin out;
    const Json& skin = r.doc["skins"][index];
    const Json& list = skin["joints"];
    const size_t n = list.size();
    if (n == 0 || n > kMaxJoints) return out;
    std::vector<int> node(n);
    std::map<int, int> jointOf; // node -> JOINTS_n value
    for (size_t k = 0; k < n; ++k) {
        node[k] = jsonIndex(list[k]);
        if (node[k] < 0 || size_t(node[k]) >= parentOf.size() || !jointOf.emplace(node[k], int(k)).second) return out;
    }
    std::vector<float> inverse;
    if (!skin["inverseBindMatrices"].isNull() &&
        (!r.readFloats(jsonIndex(skin["inverseBindMatrices"]), 16, inverse) || inverse.size() < n * 16)) {
        r.error.clear();
        return out;
    }
    std::vector<glm::mat4> world(n);
    std::vector<int> parent(n, -1), depth(n, 0);
    for (size_t k = 0; k < n; ++k) {
        world[k] = nodeMatrix(r.doc["nodes"][size_t(node[k])]);
        size_t steps = 0;
        for (int p = parentOf[size_t(node[k])]; p >= 0; p = parentOf[size_t(p)]) {
            if (++steps > kMaxChain) return out; // (a loop, or absurd)
            world[k] = nodeMatrix(r.doc["nodes"][size_t(p)]) * world[k];
            if (const auto it = jointOf.find(p); it != jointOf.end()) {
                if (parent[k] < 0) parent[k] = it->second;
                ++depth[k];
            }
        }
        if (!usableMatrix(world[k])) return out;
    }
    std::vector<int> order(n);
    for (size_t k = 0; k < n; ++k) order[k] = int(k);
    std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return depth[size_t(a)] < depth[size_t(b)]; });
    std::vector<glm::mat4> inverseBind(n, glm::mat4(1.0f));
    if (!inverse.empty())
        for (size_t k = 0; k < n; ++k) std::memcpy(glm::value_ptr(inverseBind[k]), &inverse[k * 16], 16 * sizeof(float));
    for (const int k : order)
        if (usableMatrix(inverseBind[size_t(k)])) {
            out.place = world[size_t(k)] * inverseBind[size_t(k)];
            break;
        }
    if (!usableMatrix(out.place)) return out;
    bool still = true; // (the usual file: points already where they are shown, kept to the bit)
    for (int c = 0; c < 4; ++c)
        for (int e = 0; e < 4; ++e) still &= std::abs(out.place[c][e] - (c == e ? 1.0f : 0.0f)) < 1e-6f;
    if (still) out.place = glm::mat4(1.0f);

    auto skeleton = std::make_shared<Skeleton>();
    out.joint.assign(n, 0);
    std::set<std::string> names;
    uint64_t figure = 1469598103934665603ull; // two skins over the same joints (one per mesh, as Blender writes them) pose together
    for (size_t at = 0; at < n; ++at) {
        const size_t k = size_t(order[at]);
        out.joint[k] = int(at);
        SkelJoint j;
        j.name = r.doc["nodes"][size_t(node[k])]["name"].asString().substr(0, kMaxJointNameBytes - 8);
        std::replace(j.name.begin(), j.name.end(), '/', '_');
        if (j.name.empty()) j.name = "Joint " + std::to_string(k + 1);
        const std::string plain = j.name;
        for (int copy = 2; !names.insert(j.name).second; ++copy) j.name = plain + " " + std::to_string(copy);
        j.parent = parent[k] < 0 ? -1 : out.joint[size_t(parent[k])];
        j.path = j.parent < 0 ? j.name : skeleton->joints[size_t(j.parent)].path + "/" + j.name;
        j.bind = usableMatrix(inverseBind[k]) ? out.place * glm::inverse(inverseBind[k]) : world[k];
        j.rest = j.parent < 0 ? world[k] : glm::inverse(world[size_t(parent[k])]) * world[k];
        if (!usableMatrix(j.bind) || !usableMatrix(j.rest)) return out;
        skeleton->joints.push_back(std::move(j));
    }
    for (const auto& [id, joint] : jointOf) figure = (figure ^ uint64_t(id)) * 1099511628211ull;
    skeleton->figure = figureBase ^ figure;
    skeleton->name = skin["name"].isString() && !skin["name"].asString().empty() ? skin["name"].asString().substr(0, kMaxJointNameBytes)
                                                                                 : skeleton->joints[0].name;
    skeleton->finalize();
    for (const glm::mat4& m : skeleton->inverseBind)
        if (!usableMatrix(m)) return out;
    out.skeleton = std::move(skeleton);
    return out;
}

// The joints and weights of a skinned primitive's `points` points, added to `out`. False: it has none that can be read.
bool readInfluences(GltfReader& r, const Json& attributes, const GltfSkin& skin, size_t points, SkinWeights& out) {
    std::vector<int> joints;
    std::vector<float> weights;
    size_t sets = 0;
    for (; sets < 2; ++sets) { // (a second set of four is common; the heaviest are kept)
        const std::string n = std::to_string(sets);
        const Json &ja = attributes["JOINTS_" + n], &wa = attributes["WEIGHTS_" + n];
        if (ja.isNull() || wa.isNull()) break;
        std::vector<float> j, w;
        if (!r.readFloats(jsonIndex(ja), 4, j) || !r.readFloats(jsonIndex(wa), 4, w) || j.size() != points * 4 || w.size() != points * 4) {
            r.error.clear();
            return false;
        }
        joints.resize(points * 8, -1), weights.resize(points * 8, 0.0f);
        for (size_t v = 0; v < points; ++v)
            for (size_t c = 0; c < 4; ++c) {
                const float index = j[v * 4 + c];
                if (index >= 0.0f && index < float(skin.joint.size())) joints[v * 8 + sets * 4 + c] = skin.joint[size_t(index)];
                weights[v * 8 + sets * 4 + c] = w[v * 4 + c];
            }
    }
    if (sets == 0) return false;
    SkinWeights packed;
    packInfluences(joints, weights, 8, points, 0, packed);
    out.joints.insert(out.joints.end(), packed.joints.begin(), packed.joints.end());
    out.weights.insert(out.weights.end(), packed.weights.begin(), packed.weights.end());
    return true;
}

// A material's KHR_materials_transmission / _ior / _volume: the Part's glass (core/PartGlass.h). The tint and the depth
// only mean something with a finite attenuation distance (glTF's default is none); the depth is set once the object's
// size is known.
void readGlassMaterial(const Json& material, GltfObject& o) {
    if (o.glassSeen) return;
    const Json& ext = material["extensions"];
    if (!ext.isObject()) return;
    const double transmission = ext["KHR_materials_transmission"]["transmissionFactor"].asNumber(0.0);
    if (!(transmission > 0.001)) return;
    o.glassSeen = true;
    o.glass.transmission = float(transmission);
    o.glass.ior = float(ext["KHR_materials_ior"]["ior"].asNumber(1.5));
    const Json& volume = ext["KHR_materials_volume"];
    const double distance = volume["attenuationDistance"].asNumber(std::numeric_limits<double>::infinity());
    if (std::isfinite(distance) && distance > 0.0) {
        o.attenuationDistance = distance;
        const Json& c = volume["attenuationColor"];
        if (c.isArray() && c.size() == 3)
            o.glass.tint = glm::vec3(float(c[size_t(0)].asNumber(1.0)), float(c[size_t(1)].asNumber(1.0)), float(c[size_t(2)].asNumber(1.0)));
    }
}

float srgbToLinear(float c) { return c <= 0.04045f ? c / 12.92f : std::pow((c + 0.055f) / 1.055f, 2.4f); }
float linearToSrgb(float c) { return c <= 0.0031308f ? c * 12.92f : 1.055f * std::pow(c, 1.0f / 2.4f) - 0.055f; }

// `img` at another size (bilinear), rows bottom-up as textures have them; `out` has 4 components a texel.
void resampled(const Image& img, int width, int height, std::vector<uint8_t>& out) {
    out.resize(size_t(width) * size_t(height) * 4);
    const float sx = float(img.width) / float(width), sy = float(img.height) / float(height);
    parallelFor(size_t(height), [&](size_t b, size_t e) {
        for (size_t y = b; y < e; ++y) {
            uint8_t* o = &out[y * size_t(width) * 4];
            const float fy = std::max((float(height - 1 - int(y)) + 0.5f) * sy - 0.5f, 0.0f);
            const int y0 = std::min(int(fy), img.height - 1), y1 = std::min(y0 + 1, img.height - 1);
            if (img.width == width && img.height == height) {
                std::memcpy(o, &img.rgba[size_t(height - 1 - int(y)) * size_t(width) * 4], size_t(width) * 4);
                continue;
            }
            const float ay = fy - float(y0);
            for (int x = 0; x < width; ++x, o += 4) {
                const float fx = std::max((float(x) + 0.5f) * sx - 0.5f, 0.0f);
                const int x0 = std::min(int(fx), img.width - 1), x1 = std::min(x0 + 1, img.width - 1);
                const float ax = fx - float(x0);
                const uint8_t *p = &img.rgba[(size_t(y0) * size_t(img.width) + size_t(x0)) * 4], *q = &img.rgba[(size_t(y0) * size_t(img.width) + size_t(x1)) * 4];
                const uint8_t *r = &img.rgba[(size_t(y1) * size_t(img.width) + size_t(x0)) * 4], *t = &img.rgba[(size_t(y1) * size_t(img.width) + size_t(x1)) * 4];
                for (int k = 0; k < 4; ++k)
                    o[k] = uint8_t((float(p[k]) * (1 - ax) + float(q[k]) * ax) * (1 - ay) + (float(r[k]) * (1 - ax) + float(t[k]) * ax) * ay + 0.5f);
            }
        }
    }, 32);
}

// Fills channel `c` of `tex` from `rgba` (as resampled gives it): component k of the channel is table[k][component from + k].
void fillChannel(PaintTexture& tex, Channel c, const std::vector<uint8_t>& rgba, int from, const std::array<std::array<uint8_t, 256>, 3>& table) {
    setChannelEnabled(tex, c, true);
    const int comps = channelFormat(c).components;
    std::vector<uint8_t> dense(tex.texelCount() * size_t(comps));
    parallelFor(tex.texelCount(), [&](size_t b, size_t e) {
        for (size_t i = b; i < e; ++i)
            for (int k = 0; k < comps; ++k) dense[i * size_t(comps) + size_t(k)] = table[size_t(k)][rgba[i * 4 + size_t(from + k)]];
    });
    tex.channels[size_t(c)].base.assignDense(dense);
}

template <class F>
std::array<std::array<uint8_t, 256>, 3> tableOf(F&& f) { // f(value 0..1, component)
    std::array<std::array<uint8_t, 256>, 3> t;
    for (int k = 0; k < 3; ++k)
        for (int v = 0; v < 256; ++v) t[size_t(k)][size_t(v)] = uint8_t(std::clamp(f(float(v) / 255.0f, k), 0.0f, 1.0f) * 255.0f + 0.5f);
    return t;
}

// One value all over channel `c` (a tile image of a single value takes no room).
void setChannel(PaintTexture& tex, Channel c, const glm::vec3& v) {
    setChannelEnabled(tex, c, true);
    const ChannelFormat& f = channelFormat(c);
    tex.channels[size_t(c)].base.reset(tex.width, tex.height, f.components, f.bits, TileImage::toUnits(f.bits, v.x, v.y, v.z, 0.0f));
}

std::shared_ptr<PaintTexture> GltfReader::look(int index) {
    if (index < 0 || size_t(index) >= doc["materials"].size()) return nullptr;
    if (const auto found = looks.find(index); found != looks.end()) return found->second;
    std::shared_ptr<PaintTexture>& out = looks[index];
    const Json& material = doc["materials"][size_t(index)];
    const Json& pbr = material["pbrMetallicRoughness"];
    const BaseColor bc = baseColor(index);
    const std::shared_ptr<const Image> color = bc.image >= 0 ? image(bc.image) : nullptr;
    const int ormIndex = slotImage(pbr["metallicRoughnessTexture"]), aoIndex = slotImage(material["occlusionTexture"]);
    std::shared_ptr<const Image> normal, orm, ao;
    if (const int i = slotImage(material["normalTexture"]); i >= 0) normal = decode(i, mapPixels);
    if (ormIndex >= 0) orm = decode(ormIndex, mapPixels);
    if (aoIndex >= 0) ao = aoIndex == ormIndex ? orm : decode(aoIndex, mapPixels);
    const float strength[3] = {factor(material["emissiveFactor"][0], 0.0f), factor(material["emissiveFactor"][1], 0.0f), factor(material["emissiveFactor"][2], 0.0f)};
    const int glowIndex = slotImage(material["emissiveTexture"]);
    const bool glows = strength[0] + strength[1] + strength[2] > 0.0f;
    const std::shared_ptr<const Image> glow = glows && glowIndex >= 0 ? decode(glowIndex, mapPixels) : nullptr;
    if (!color && !normal && !orm && !ao && !glow) return nullptr;

    // As large as its colour; its finest map where that has more to show (no larger than what is made here otherwise).
    int width = color ? color->width : 4, height = color ? color->height : 4;
    for (const auto& map : {normal, orm, ao, glow})
        if (map && std::max(map->width, map->height) <= kMaxLookSize && map->width > width && map->height > height) width = map->width, height = map->height;
    auto tex = makeTexture(width, height);
    std::vector<uint8_t> rgba;
    const auto painted = tableOf([&](float v, int k) { return linearToSrgb(srgbToLinear(v) * bc.factor[k]); });
    const bool clear = material["alphaMode"].isString() && material["alphaMode"].asString() != "OPAQUE";
    if (color) {
        resampled(*color, width, height, rgba);
        if (clear) {
            const float alpha = pbr["baseColorFactor"].size() == 4 ? factor(pbr["baseColorFactor"][3], 1.0f) : 1.0f;
            const bool mask = material["alphaMode"].asString() == "MASK";
            const float cutoff = factor(material["alphaCutoff"], 0.5f);
            const auto seen = tableOf([&](float v, int) { return mask ? (v * alpha >= cutoff ? 1.0f : 0.0f) : v * alpha; });
            bool any = false;
            for (size_t i = 3; i < rgba.size() && !any; i += 4) any = seen[0][rgba[i]] < 255;
            if (any) fillChannel(*tex, Channel::Opacity, rgba, 3, seen);
        }
        for (size_t i = 0; i < rgba.size(); i += 4) {
            for (size_t k = 0; k < 3; ++k) rgba[i + k] = painted[k][rgba[i + k]];
            rgba[i + 3] = 255;
        }
        tex->pixels = std::move(rgba);
        rgba.clear();
    } else {
        for (size_t i = 0; i < tex->pixels.size(); i += 4)
            for (size_t k = 0; k < 3; ++k) tex->pixels[i + k] = painted[k][255];
    }
    const float metallic = factor(pbr["metallicFactor"], 1.0f), roughness = factor(pbr["roughnessFactor"], 1.0f);
    if (orm) {
        resampled(*orm, width, height, rgba);
        fillChannel(*tex, Channel::Roughness, rgba, 1, tableOf([&](float v, int) { return v * roughness; }));
        fillChannel(*tex, Channel::Metallic, rgba, 2, tableOf([&](float v, int) { return v * metallic; }));
    } else if ((!pbr["metallicFactor"].isNull() || !pbr["roughnessFactor"].isNull()) &&
               (metallic > 0.0f || std::abs(roughness - 0.65f) > 0.005f)) { // (0 and 0.65: what an export writes for a texture without them)
        setChannel(*tex, Channel::Roughness, glm::vec3(roughness));
        setChannel(*tex, Channel::Metallic, glm::vec3(metallic));
    }
    if (ao) {
        const float much = factor(material["occlusionTexture"]["strength"], 1.0f);
        if (ao != orm) resampled(*ao, width, height, rgba);
        fillChannel(*tex, Channel::AO, rgba, 0, tableOf([&](float v, int) { return 1.0f + much * (v - 1.0f); }));
    }
    if (normal) {
        resampled(*normal, width, height, rgba);
        if (const float scale = factor(material["normalTexture"]["scale"], 1.0f, 8.0f); scale != 1.0f)
            for (size_t i = 0; i < rgba.size(); i += 4) {
                glm::vec3 n = decodeNormal(float(rgba[i]) / 255.0f, float(rgba[i + 1]) / 255.0f, float(rgba[i + 2]) / 255.0f) * glm::vec3(scale, scale, 1.0f);
                n /= std::max(glm::length(n), 1e-6f);
                for (int k = 0; k < 3; ++k) rgba[i + size_t(k)] = uint8_t((n[k] * 0.5f + 0.5f) * 255.0f + 0.5f);
            }
        fillChannel(*tex, Channel::Normal, rgba, 0, tableOf([](float v, int) { return v; }));
    }
    if (glow) {
        resampled(*glow, width, height, rgba);
        fillChannel(*tex, Channel::Emissive, rgba, 0, tableOf([&](float v, int k) { return linearToSrgb(srgbToLinear(v) * strength[k]); }));
    } else if (glows && glowIndex < 0) {
        setChannel(*tex, Channel::Emissive, sf::linearToSrgb(glm::vec3(strength[0], strength[1], strength[2])));
    }
    tex->markAllDirty();
    return out = std::move(tex);
}

// The Part's texture from the materials of its primitives: the one they all share, or theirs side by side in one picture
// (core/TextureAtlas.h), with `m`'s UVs moved along. A primitive without one is its plain colour there.
std::shared_ptr<PaintTexture> lookOf(Mesh& m, const std::vector<GltfObject::Slot>& slots) {
    const std::shared_ptr<PaintTexture>& first = slots.front().look;
    if (std::all_of(slots.begin(), slots.end(), [&](const GltfObject::Slot& s) { return s.look == first; })) return first;
    std::map<int, std::shared_ptr<PaintTexture>> plain; // material -> a texture of its colour
    std::vector<Mesh> parts(slots.size());
    std::vector<const Mesh*> refs;
    for (size_t i = 0; i < slots.size(); ++i) {
        const GltfObject::Slot& s = slots[i];
        Mesh& p = parts[i];
        p.positions = m.positions; // (a repeating layout is made anew from the shape)
        p.triangles.assign(m.triangles.begin() + std::ptrdiff_t(s.firstTriangle), m.triangles.begin() + std::ptrdiff_t(s.endTriangle));
        p.uvs.assign(m.uvs.begin() + std::ptrdiff_t(s.firstTriangle * 3), m.uvs.begin() + std::ptrdiff_t(s.endTriangle * 3));
        p.texture = s.look;
        if (!s.look) {
            std::shared_ptr<PaintTexture>& t = plain[s.material];
            if (!t) {
                t = makeTexture(16, 16);
                const glm::vec3 c = sf::linearToSrgb(s.factor);
                for (size_t k = 0; k < t->pixels.size(); ++k)
                    if (k % 4 < 3) t->pixels[k] = uint8_t(std::clamp(c[int(k % 4)], 0.0f, 1.0f) * 255.0f + 0.5f);
            }
            p.texture = t;
            p.uvs.assign(p.triangles.size() * 3, glm::vec2(0.5f));
        }
        if (!p.triangles.empty()) refs.push_back(&p);
    }
    PackedTextures packed = packTextures(refs);
    if (packed.texture && packed.uvs.size() == m.uvs.size()) m.uvs = std::move(packed.uvs);
    return packed.texture;
}

// Splits a GLB container into its JSON text and BIN chunk; false with `error` on a malformed container.
bool parseGlb(const std::vector<uint8_t>& file, std::string& jsonText, std::vector<uint8_t>& bin, bool& hasBin,
              std::string& error) {
    uint32_t version, total;
    std::memcpy(&version, file.data() + 4, 4);
    std::memcpy(&total, file.data() + 8, 4);
    if (version != 2) {
        error = "Unsupported GLB version " + std::to_string(version);
        return false;
    }
    // The header's length may not exceed the file; trailing bytes after it are ignored.
    if (total < 12 || total > file.size()) {
        error = "Truncated GLB file";
        return false;
    }
    const size_t end = total;
    size_t offset = 12;
    bool hasJson = false;
    while (end - offset >= 8) {
        uint32_t len, type;
        std::memcpy(&len, file.data() + offset, 4);
        std::memcpy(&type, file.data() + offset + 4, 4);
        offset += 8;
        if (len > end - offset) {
            error = "Truncated GLB file";
            return false;
        }
        if (type == 0x4E4F534A && !hasJson) {
            jsonText.assign(reinterpret_cast<const char*>(file.data() + offset), len);
            hasJson = true;
        } else if (type == 0x004E4942 && !hasBin) {
            bin.assign(file.begin() + std::ptrdiff_t(offset), file.begin() + std::ptrdiff_t(offset + len));
            hasBin = true;
        }
        // Chunks are 4-byte aligned; a last chunk may end without its padding.
        offset += std::min<size_t>((size_t(len) + 3) & ~size_t(3), end - offset);
    }
    if (!hasJson) {
        error = "GLB file has no JSON chunk";
        return false;
    }
    return true;
}

bool readGltf(const std::string& path, bool split, std::vector<MeshObject>& out, std::string& error,
              SplatCloud* splatsOut, CornerNormals* shading = nullptr) {
    const std::filesystem::path fsPath(std::u8string(path.begin(), path.end()));
    std::vector<uint8_t> file;
    if (!readFile(fsPath, file)) {
        error = "Cannot open " + path;
        return false;
    }

    GltfReader r;
    r.modelFolder = fsPath.parent_path();
    if (r.modelFolder.empty()) r.modelFolder = ".";
    std::string jsonText;
    std::vector<uint8_t> glbBin;
    bool hasGlbBin = false;
    if (file.size() >= 12 && std::memcmp(file.data(), "glTF", 4) == 0) {
        if (!parseGlb(file, jsonText, glbBin, hasGlbBin, error)) return false;
    } else {
        jsonText.assign(file.begin(), file.end());
    }
    if (!Json::parse(jsonText, r.doc, error)) {
        error = "Invalid glTF JSON: " + error;
        return false;
    }

    if (r.doc["buffers"].size() > kMaxBuffers) {
        error = "Too many buffers";
        return false;
    }
    uint64_t bufferBytes = 0;
    for (size_t i = 0; i < r.doc["buffers"].size(); ++i) {
        const std::string& uri = r.doc["buffers"][i]["uri"].asString();
        std::vector<uint8_t> data;
        if (uri.empty() && i == 0 && hasGlbBin) {
            data = std::move(glbBin);
        } else if (uri.rfind("data:", 0) == 0) {
            size_t comma = uri.find(',');
            if (comma == std::string::npos) {
                error = "Bad data URI";
                return false;
            }
            data = base64Decode(uri.substr(comma + 1));
        } else if (!uri.empty()) {
            const std::filesystem::path rel(std::u8string(uri.begin(), uri.end()));
            if (uri.find("..") != std::string::npos || rel.is_absolute() || rel.has_root_name() || rel.has_root_directory()) {
                error = "Refusing buffer path outside the model's folder: " + uri;
                return false;
            }
            const std::filesystem::path full = fsPath.parent_path() / rel;
            std::error_code ec;
            if (!std::filesystem::is_regular_file(full, ec)) {
                error = "Missing buffer file: " + uri;
                return false;
            }
            const uintmax_t size = std::filesystem::file_size(full, ec);
            if (ec || size > kMaxBufferBytes - bufferBytes) {
                error = "Buffers are too large: " + uri;
                return false;
            }
            if (!readFile(full, data)) {
                error = "Missing buffer file: " + uri;
                return false;
            }
        }
        if (data.size() > kMaxBufferBytes - bufferBytes) {
            error = "Buffers are too large";
            return false;
        }
        bufferBytes += data.size();
        r.buffers.push_back(std::move(data));
    }

    std::vector<GltfObject> objects(1);
    size_t totalVertices = 0, totalTriangles = 0, totalDeltas = 0;

    SplatCloud splats;
    auto readSplats = [&](const Json& prim, const glm::mat4& world) -> bool {
        const Json& at = prim["attributes"];
        const char* prefix = "KHR_gaussian_splatting:";
        auto attr = [&](const std::string& n) { return jsonIndex(at[n]); };
        const int pos = attr("POSITION"), rot = attr(std::string(prefix) + "ROTATION"),
                  scl = attr(std::string(prefix) + "SCALE"), opa = attr(std::string(prefix) + "OPACITY"),
                  dc = attr(std::string(prefix) + "SH_DEGREE_0_COEF_0");
        if (pos < 0 || rot < 0 || scl < 0 || opa < 0 || dc < 0) return r.fail("Incomplete KHR_gaussian_splatting primitive");
        std::vector<glm::vec3> p;
        std::vector<float> q, sc, op, c0;
        if (!r.readVec3(pos, p) || !r.readFloats(rot, 4, q) || !r.readFloats(scl, 3, sc) || !r.readFloats(opa, 1, op) ||
            !r.readFloats(dc, 3, c0))
            return false;
        const size_t n = p.size();
        if (q.size() != n * 4 || sc.size() != n * 3 || op.size() != n || c0.size() != n * 3)
            return r.fail("KHR_gaussian_splatting attributes have different counts");
        int degree = 0;
        for (int d = 1; d <= 3; ++d) {
            bool complete = true;
            for (int m = 0; m < 2 * d + 1; ++m)
                complete &= attr(std::string(prefix) + "SH_DEGREE_" + std::to_string(d) + "_COEF_" + std::to_string(m)) >= 0;
            if (!complete) break;
            degree = d;
        }
        splats.resize(n, degree);
        const size_t K = size_t(splats.shCount());
        for (size_t i = 0; i < n; ++i) {
            splats.positions[i] = p[i];
            glm::quat qq(q[i * 4 + 3], q[i * 4], q[i * 4 + 1], q[i * 4 + 2]); // glTF stores x, y, z, w
            const float len = glm::length(qq);
            splats.rotations[i] = len > 0.0f ? qq / len : glm::quat(1.0f, 0.0f, 0.0f, 0.0f);
            splats.scales[i] = glm::vec3(sc[i * 3], sc[i * 3 + 1], sc[i * 3 + 2]);
            splats.opacities[i] = op[i];
            splats.sh[i * K] = glm::vec3(c0[i * 3], c0[i * 3 + 1], c0[i * 3 + 2]);
        }
        for (size_t k = 1; k < K; ++k) {
            const int d = int(std::sqrt(double(k)) + 1e-9), m = int(k) - d * d;
            std::vector<float> coef;
            if (!r.readFloats(attr(std::string(prefix) + "SH_DEGREE_" + std::to_string(d) + "_COEF_" + std::to_string(m)), 3, coef))
                return false;
            if (coef.size() != n * 3) return r.fail("KHR_gaussian_splatting SH count mismatch");
            for (size_t i = 0; i < n; ++i) splats.sh[i * K + k] = glm::vec3(coef[i * 3], coef[i * 3 + 1], coef[i * 3 + 2]);
        }
        splats.transform = world;
        return true;
    };

    std::vector<int> parentOf(r.doc["nodes"].size(), -1);
    for (size_t i = 0; i < parentOf.size(); ++i)
        for (const Json& child : r.doc["nodes"][i]["children"].items())
            if (const int c = jsonIndex(child); c >= 0 && size_t(c) < parentOf.size() && parentOf[size_t(c)] < 0) parentOf[size_t(c)] = int(i);
    const uint64_t figureBase = (uint64_t(std::random_device{}()) << 32) ^ std::random_device{}(); // (a second import poses on its own)
    std::map<int, GltfSkin> skins;
    auto skinAt = [&](const Json& node) -> const GltfSkin* {
        const int i = node["skin"].isNull() ? -1 : jsonIndex(node["skin"]);
        if (i < 0 || size_t(i) >= r.doc["skins"].size()) return nullptr;
        auto it = skins.find(i);
        if (it == skins.end()) it = skins.emplace(i, readSkin(r, size_t(i), parentOf, figureBase)).first;
        return it->second.skeleton ? &it->second : nullptr;
    };

    // glTF nodes form trees, so each node is visited once: shared children or cycles can't multiply the work.
    std::vector<char> visited(r.doc["nodes"].size(), 0);
    std::function<bool(int, const glm::mat4&, int)> visit = [&](int nodeIndex, const glm::mat4& parent, int depth) {
        if (depth > 64) return r.fail("Node hierarchy too deep");
        if (nodeIndex < 0 || size_t(nodeIndex) >= visited.size()) return r.fail("Node index out of range");
        if (visited[size_t(nodeIndex)]) return true;
        visited[size_t(nodeIndex)] = 1;
        const Json& node = r.doc["nodes"][size_t(nodeIndex)];
        const glm::mat4 world = parent * nodeMatrix(node);
        if (!node["mesh"].isNull()) {
            const GltfSkin* skin = skinAt(node);
            const glm::mat4 place = skin ? skin->place : world;
            const glm::mat3 linear(place);
            const int meshIndex = jsonIndex(node["mesh"]);
            if (meshIndex < 0 || size_t(meshIndex) >= r.doc["meshes"].size()) return r.fail("Mesh index out of range");
            const Json& mesh = r.doc["meshes"][size_t(meshIndex)];
            // Splitting: every node with a mesh is its own object (its primitives are material slots).
            if (split && (objects.size() > 1 || !objects[0].m.triangles.empty() || !objects[0].name.empty()))
                objects.emplace_back();
            GltfObject& o = objects.back();
            if (split && o.name.empty()) {
                o.name = node["name"].isString() ? node["name"].asString() : mesh["name"].asString();
                if (o.name.empty()) o.name = "Mesh " + std::to_string(objects.size());
            }
            Mesh& m = o.m;
            if (split && skin) o.skeleton = skin->skeleton, o.skinned = true;
            auto& targetDeltas = o.targetDeltas;
            auto& targetNames = o.targetNames;
            auto& targetWeights = o.targetWeights;
            bool& targetsConsistent = o.targetsConsistent;
            for (const Json& prim : mesh["primitives"].items()) {
                const Json& gs = prim["extensions"]["KHR_gaussian_splatting"];
                if (gs.isObject()) {
                    if (splatsOut && splats.empty() && !readSplats(prim, world)) return false;
                    continue;
                }
                if (!prim["mode"].isNull() && jsonEnum(prim["mode"]) != 4) continue; // triangles only
                const int materialIndex = prim["material"].isNull() ? -1 : jsonIndex(prim["material"]);
                if (materialIndex >= 0 && size_t(materialIndex) < r.doc["materials"].size())
                    readGlassMaterial(r.doc["materials"][size_t(materialIndex)], o);
                if (prim["attributes"]["POSITION"].isNull()) continue;
                std::vector<glm::vec3> pos;
                if (!r.readVec3(jsonIndex(prim["attributes"]["POSITION"]), pos)) return false;
                std::vector<uint32_t> idx;
                if (!prim["indices"].isNull()) {
                    if (!r.readIndices(jsonIndex(prim["indices"]), idx)) return false;
                } else {
                    idx.resize(pos.size());
                    for (uint32_t i = 0; i < idx.size(); ++i) idx[i] = i;
                }
                if (pos.size() > kMaxImportVertices - totalVertices || idx.size() / 3 > kMaxImportTriangles - totalTriangles)
                    return r.fail("Model is too large to import");
                totalVertices += pos.size();
                totalTriangles += idx.size() / 3;
                const uint32_t baseIndex = uint32_t(m.positions.size());
                for (const auto& p : pos) m.positions.push_back(glm::vec3(place * glm::vec4(p, 1.0f)));
                if (o.skinned) o.skinned = readInfluences(r, prim["attributes"], *skin, pos.size(), o.skin);
                // Vertex colours (COLOR_0 is linear RGB or RGBA); primitives without them are white.
                const Json& colorAcc = prim["attributes"]["COLOR_0"];
                if (!colorAcc.isNull()) {
                    const int ci = jsonIndex(colorAcc);
                    const int comps = r.doc["accessors"][size_t(std::max(ci, 0))]["type"].asString() == "VEC4" ? 4 : 3;
                    std::vector<float> c;
                    if (!r.readFloats(ci, comps, c)) return false;
                    m.colors.resize(baseIndex, glm::vec3(1.0f));
                    for (size_t i = 0; i < pos.size(); ++i)
                        m.colors.push_back(i * size_t(comps) + 2 < c.size()
                                               ? glm::vec3(c[i * size_t(comps)], c[i * size_t(comps) + 1], c[i * size_t(comps) + 2])
                                               : glm::vec3(1.0f));
                } else if (!m.colors.empty()) {
                    m.colors.resize(m.positions.size(), glm::vec3(1.0f));
                }
                // TEXCOORD_0 (glTF V runs down); Mesh::uvs holds one per corner either way until the end.
                std::vector<float> uv;
                const Json& uvAcc = prim["attributes"]["TEXCOORD_0"];
                if (!uvAcc.isNull()) {
                    if (!r.readFloats(jsonIndex(uvAcc), 2, uv)) return false;
                    o.uvs = true;
                }
                const size_t firstTriangle = m.triangles.size();
                for (size_t t = 0; t + 2 < idx.size(); t += 3) {
                    if (idx[t] >= pos.size() || idx[t + 1] >= pos.size() || idx[t + 2] >= pos.size())
                        return r.fail("Index out of range");
                    m.triangles.push_back({baseIndex + idx[t], baseIndex + idx[t + 1], baseIndex + idx[t + 2]});
                    for (size_t c = 0; c < 3; ++c) {
                        const size_t i = idx[t + c];
                        m.uvs.push_back(i * 2 + 1 < uv.size() ? glm::vec2(uv[i * 2], 1.0f - uv[i * 2 + 1]) : glm::vec2(0.0f));
                    }
                }
                if (shading) {
                    std::vector<glm::vec3> normals;
                    if (!prim["attributes"]["NORMAL"].isNull() && !r.readVec3(jsonIndex(prim["attributes"]["NORMAL"]), normals)) return false;
                    const glm::mat3 turn = glm::inverseTranspose(linear);
                    for (size_t t = firstTriangle; t < m.triangles.size(); ++t)
                        for (int c = 0; c < 3; ++c)
                            o.normals.push_back(normals.size() == pos.size() ? turn * normals[m.triangles[t][c] - baseIndex] : glm::vec3(0.0f));
                }
                o.twoSided |= r.doc["materials"][size_t(std::max(materialIndex, 0))]["doubleSided"].asBool(false) && materialIndex >= 0;
                o.slots.push_back({size_t(baseIndex), size_t(baseIndex) + pos.size(), firstTriangle, m.triangles.size(), materialIndex,
                                   uv.empty() ? nullptr : r.look(materialIndex), r.baseColor(materialIndex).factor});

                // Morph targets -> sculpt layers (only when every primitive has the same set).
                const Json& targets = prim["targets"];
                if (targetDeltas.empty() && baseIndex == 0) {
                    if (targets.size() > kMaxMorphTargets) return r.fail("Too many morph targets");
                    targetDeltas.resize(targets.size());
                    for (size_t k = 0; k < targets.size(); ++k) {
                        const Json& names = mesh["extras"]["targetNames"];
                        targetNames.push_back(names[k].isString() ? names[k].asString() : "Shape " + std::to_string(k + 1));
                        targetWeights.push_back(toFloat(mesh["weights"][k].asNumber(0.0)));
                    }
                } else if (targets.size() != targetDeltas.size()) {
                    targetsConsistent = false;
                }
                if (!targetDeltas.empty() &&
                    (pos.size() > kMaxMorphDeltas / targetDeltas.size() ||
                     pos.size() * targetDeltas.size() > kMaxMorphDeltas - totalDeltas))
                    return r.fail("Morph targets are too large to import");
                totalDeltas += pos.size() * targetDeltas.size();
                for (size_t k = 0; k < targetDeltas.size(); ++k) {
                    std::vector<glm::vec3> d(pos.size(), glm::vec3(0.0f));
                    if (k < targets.size() && !targets[k]["POSITION"].isNull() &&
                        !r.readVec3(jsonIndex(targets[k]["POSITION"]), d))
                        return false;
                    d.resize(pos.size(), glm::vec3(0.0f));
                    for (const auto& v : d) targetDeltas[k].push_back(linear * v);
                }
            }
        }
        for (const Json& child : node["children"].items())
            if (!visit(jsonIndex(child), world, depth + 1)) return false;
        return true;
    };

    const Json& scenes = r.doc["scenes"];
    if (scenes.size() > 0) {
        size_t sceneIndex = 0;
        if (!optionalWhole(r.doc["scene"], kMaxJsonInteger, 0, sceneIndex) || sceneIndex >= scenes.size()) {
            error = "Scene index out of range";
            return false;
        }
        const Json& scene = scenes[sceneIndex];
        for (const Json& n : scene["nodes"].items())
            if (!visit(jsonIndex(n), glm::mat4(1.0f), 0)) {
                error = r.error;
                return false;
            }
    } else {
        // No scene: every root node (one that is nobody's child), so children keep their parents' transforms.
        std::vector<char> isChild(r.doc["nodes"].size(), 0);
        for (const Json& node : r.doc["nodes"].items())
            for (const Json& child : node["children"].items()) {
                const int c = jsonIndex(child);
                if (c >= 0 && size_t(c) < isChild.size()) isChild[size_t(c)] = 1;
            }
        for (size_t i = 0; i < r.doc["nodes"].size(); ++i)
            if (!isChild[i] && !visit(int(i), glm::mat4(1.0f), 0)) {
                error = r.error;
                return false;
            }
    }
    if (splatsOut && !splats.empty()) {
        auto stem = std::filesystem::path(fsPath).stem().u8string();
        splats.name = std::string(stem.begin(), stem.end());
        *splatsOut = std::move(splats);
    }
    out.clear();
    for (auto& o : objects) {
        if (o.m.triangles.empty()) continue;
        // Weld vertices split along UV/normal seams so strokes don't tear the surface.
        std::vector<SculptLayer> layers;
        if (o.targetsConsistent)
            for (size_t k = 0; k < o.targetDeltas.size(); ++k)
                layers.push_back({o.targetNames[k], std::move(o.targetDeltas[k]), o.targetWeights[k]});
        if (!o.m.colors.empty()) o.m.colors.resize(o.m.positions.size(), glm::vec3(1.0f));
        if (!o.uvs) o.m.uvs.clear();
        // A colour factor without a texture becomes vertex colour (both linear).
        std::shared_ptr<PaintTexture> look;
        if (!o.m.uvs.empty() && std::any_of(o.slots.begin(), o.slots.end(), [](const GltfObject::Slot& s) { return s.look != nullptr; })) look = lookOf(o.m, o.slots);
        if (!look)
            for (const GltfObject::Slot& f : o.slots) {
                if (f.factor == glm::vec3(1.0f)) continue;
                if (o.m.colors.size() != o.m.positions.size()) o.m.colors.resize(o.m.positions.size(), glm::vec3(1.0f));
                for (size_t v = f.firstVertex; v < f.endVertex && v < o.m.colors.size(); ++v) o.m.colors[v] *= f.factor;
            }
        PartGlass glass;
        if (o.glassSeen) {
            glass = o.glass;
            if (std::isfinite(o.attenuationDistance)) { // the depth in quarter-sizes of the object
                glm::vec3 lo(std::numeric_limits<float>::max()), hi(std::numeric_limits<float>::lowest());
                for (const glm::vec3& p : o.m.positions) lo = glm::min(lo, p), hi = glm::max(hi, p);
                const float size = glm::length(hi - lo);
                if (size > 0.0f) glass.depth = float(o.attenuationDistance) / (kGlassWallFraction * size);
            }
            glass = clampedGlass(glass);
        }
        std::vector<uint32_t> kept, movedTo;
        Mesh welded = weldImported(o.m, layers, &kept, &movedTo);
        if (shading) shading->addRead(o.m, o.normals, movedTo, welded);
        if (o.skinned && o.skin.joints.size() == o.m.vertexCount()) { // (as UsdIO: a welded point keeps the joints of the one it was made from)
            auto weights = std::make_shared<SkinWeights>();
            weights->joints.reserve(kept.size());
            weights->weights.reserve(kept.size());
            for (const uint32_t v : kept) weights->joints.push_back(o.skin.joints[v]), weights->weights.push_back(o.skin.weights[v]);
            auto rig = std::make_shared<SkinRig>();
            rig->skeleton = o.skeleton;
            rig->weights = std::move(weights);
            rig->pose.assign(o.skeleton->joints.size(), glm::quat(1, 0, 0, 0));
            welded.skin = std::move(rig);
            poseImported(welded, restPose(*o.skeleton));
        }
        if (look && hasCornerUvs(welded)) welded.texture = look;
        out.push_back({o.name, std::move(welded), glass, o.twoSided});
    }
    if (out.empty() && !(splatsOut && !splatsOut->empty())) {
        error = r.error.empty() ? "No triangle meshes found in " + path : r.error;
        return false;
    }
    return true;
}

} // namespace

bool loadGltf(const std::string& path, Mesh& out, std::string& error, SplatCloud* splatsOut) {
    std::vector<MeshObject> objects;
    if (!readGltf(path, false, objects, error, splatsOut)) return false;
    out = objects.empty() ? Mesh() : std::move(objects.front().mesh);
    return true;
}

bool loadGltf(const std::string& path, std::vector<MeshObject>& out, std::string& error, SplatCloud* splatsOut, CornerNormals* shading) {
    return readGltf(path, true, out, error, splatsOut, shading);
}

} // namespace sf
