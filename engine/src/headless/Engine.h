// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// One scene, driven by JSON requests: {op, ...} in, {ok, message, ...} out. Everything runs at once and answers when it is
// done. The ops are listed in docs/engine.md.
#pragma once
#include "core/Commands.h"
#include "core/Document.h"
#include "core/Image.h"
#include "core/Json.h"
#include "core/UndoBatch.h"

#include <memory>
#include <optional>
#include <vector>

namespace sf {

// A list of steps that is one undo step, and none at all when it fails (Agent.cpp).
struct StepBatch {
    HistoryMark mark;
    PartListState parts;
    uint32_t active;
    UndoBatchScope scope;
    explicit StepBatch(const Document& doc) : mark(markHistory(doc)), parts(doc), active(doc.activePartInfo().id) {}
};

// A cleaned copy that stands beside what it was made from, until one of the two is chosen (Models.cpp).
struct Choice {
    uint32_t copy = 0;
    std::vector<uint32_t> originals;
    uint64_t epoch = 0;
};

class Engine {
public:
    Engine();
    Json call(const Json& request);

private:
    CommandResult run(const std::string& name, const Args& args);
    Json catalog() const;
    Json library() const;
    Json scene() const;
    // Agent.cpp
    void begin();
    bool end(bool undo);
    void probe(const Json& request, Json& out);
    void warp(const Json& request, Json& out);
    void stats(uint32_t id, Json& out) const;
    // Paint.cpp
    CommandResult project(const Json& request);
    // View.cpp
    void view(const Json& request, Json& out);
    // Models.cpp
    CommandResult save(const std::string& path, const std::string& mode, uint32_t part, const std::string& called);
    void merge(const Json& request, Json& out);
    void clean(const Json& request, Json& out);
    CommandResult keep(const std::string& which);
    bool choosing() const;

    CommandRegistry commands_;
    Document doc_;
    std::unique_ptr<StepBatch> batch_;
    std::optional<Choice> choice_;
    Image picture_; // the last one asked for; its pixels are read straight from memory
    std::vector<uint8_t> file_; // and the last one asked for as a file, the same way
};

// A model file in, a changed model file out: no scene (Models.cpp).
Json fileJob(const Json& request);

} // namespace sf
