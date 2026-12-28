// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
#include "headless/Assets.h"

#include <cstdio>
#include <mutex>

namespace sf::assets {

namespace {
LazyAsset* g_first = nullptr;
std::string g_folder = "assets";
std::mutex g_mutex;
} // namespace

LazyAsset::LazyAsset(const char* name_, unsigned char* data_, unsigned long long size_) : name(name_), data(data_), size(size_), next(g_first) { g_first = this; }

void setFolder(const std::string& folder) { g_folder = folder; }

bool need(const void* data) {
    const std::lock_guard<std::mutex> lock(g_mutex);
    for (LazyAsset* a = g_first; a; a = a->next) {
        if (a->data != data) continue;
        if (a->loaded) return true;
        FILE* f = std::fopen((g_folder + "/" + a->name + ".bin").c_str(), "rb");
        if (!f) return false;
        a->loaded = std::fread(a->data, 1, size_t(a->size), f) == size_t(a->size);
        std::fclose(f);
        return a->loaded;
    }
    return true;
}

} // namespace sf::assets
