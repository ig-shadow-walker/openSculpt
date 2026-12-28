// openSculpt - headless digital sculpting for people and agents
// SPDX-License-Identifier: GPL-3.0-or-later
//
// sculpt_call(json) -> json, the caller's to free. The first call may be {op: "start", assets: <folder>}.
#include "headless/Assets.h"
#include "headless/Engine.h"
#include "headless/Talk.h"

#include <emscripten.h>

#include <cstring>
#include <exception>
#include <memory>
#include <new>

#ifndef __EMSCRIPTEN_PTHREADS__
#include <pthread.h>

// THE BUILD WITHOUT THREADS. The core starts its helpers with std::thread and waits for them right after: here one does its work at
// once, as the start of it, and is done when it is joined.
extern "C" int pthread_create(pthread_t* thread, const pthread_attr_t*, void* (*run)(void*), void* arg) {
    static uintptr_t made = 0;
    *thread = reinterpret_cast<pthread_t>(++made); // (never 0: std::thread takes that for "no thread")
    run(arg);
    return 0;
}
extern "C" int pthread_join(pthread_t, void** result) {
    if (result) *result = nullptr;
    return 0;
}
#endif

extern "C" EMSCRIPTEN_KEEPALIVE char* sculpt_call(const char* text) {
    using namespace sf;
    static std::unique_ptr<Engine> engine;
    Json request, answer = Json::object();
    std::string error;
    try {
        if (!Json::parse(text, request, error)) {
            talk::say(answer, false, error);
        } else if (request["op"].asString() == "start") {
            if (const std::string& folder = request["assets"].asString(); !folder.empty()) assets::setFolder(folder);
            engine = std::make_unique<Engine>();
            talk::say(answer, true, "");
        } else {
            if (!engine) engine = std::make_unique<Engine>();
            answer = engine->call(request);
        }
    } catch (const std::bad_alloc&) {
        talk::say(answer, false, "There is not enough memory for this: 4 GB is the most it can use");
    } catch (const std::exception& e) {
        talk::say(answer, false, e.what());
    }
    return strdup(answer.dump().c_str());
}
