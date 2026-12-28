// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Built-in files that stay out of the program (cmake/EmbedFile.cmake): each is an empty buffer until something is about to
// read it, then it is read from the folder of assets that comes with the package (<symbol>.bin). A start so costs nothing for
// heads, starter meshes and insert sets nobody asked for.
#pragma once
#include <string>
namespace sf::assets {
struct LazyAsset {
    const char* name;
    unsigned char* data;
    unsigned long long size;
    bool loaded = false;
    LazyAsset* next;
    LazyAsset(const char* name, unsigned char* data, unsigned long long size);
};
void setFolder(const std::string& folder);
// Reads the asset `data` belongs to, once. True when it is there (or when `data` is not one of these).
bool need(const void* data);
} // namespace sf::assets
