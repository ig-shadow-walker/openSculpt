# The sculpting engine as one WebAssembly module for Node (see README.md in this folder).
#
#   emcmake cmake -S engine -B build/engine -G Ninja && cmake --build build/engine
#
# writes wasm/: sculpt-engine.mjs, sculpt-engine.wasm and the assets it reads when they are wanted.
cmake_minimum_required(VERSION 3.24)
project(openSculptEngine LANGUAGES C CXX)

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "Build it with Emscripten: emcmake cmake -S engine -B build/engine -G Ninja")
endif()
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(SCULPT_THREADS "Use the computer's cores (Node worker threads)" ON)
set(SCULPT_OUT "${CMAKE_CURRENT_SOURCE_DIR}/../wasm" CACHE PATH "Where the module goes")

file(GLOB sources CONFIGURE_DEPENDS src/core/*.cpp src/io/*.cpp src/headless/*.cpp)

# --- Files inside the module, and files beside it
set(embedded
  recipeWornMetal=materials/worn_metal.sfmaterial recipePaintedEdges=materials/painted_edges.sfmaterial
  recipeDirtAndDust=materials/dirt_and_dust.sfmaterial recipeRustedIron=materials/rusted_iron.sfmaterial
  recipeWax=materials/wax.sfmaterial recipeOilStain=materials/oil_stain.sfmaterial
  recipeClearGlass=materials/clear_glass.sfmaterial recipeWater=materials/water.sfmaterial
  recipeDiamond=materials/diamond.sfmaterial recipeFrostedGlass=materials/frosted_glass.sfmaterial
  faceLandmarkTableData=gnm/face-landmarks.tsv)
set(lazy
  faceTemplateData=face/ict-arkit.sfface gnmHeadData=gnm/gnm-head.bin.z
  starterHumanHead=starter/human-head.sfproj.z starterBust=starter/bust.sfproj.z starterFullBody=starter/full-body.sfproj.z
  starterHumanMale=starter/human-male.sfproj.z starterHand=starter/hand.sfproj.z starterFoot=starter/foot.sfproj.z
  starterEar=starter/ear.sfproj.z starterEye=starter/eye.sfproj.z starterStylisedHead=starter/stylised-head.sfproj.z
  starterCreatureHead=starter/creature-head.sfproj.z starterTorso=starter/torso.sfproj.z
  starterRoundedBox=starter/rounded-box.sfproj.z starterCylinder=starter/cylinder.sfproj.z
  starterCapsule=starter/capsule.sfproj.z starterRing=starter/ring.sfproj.z
  hdriPhotoStudio=hdri/brown_photostudio_02.hdr hdriSmallStudio=hdri/studio_small_09.hdr
  hdriOutdoorSky=hdri/kloofendal_48d_partly_cloudy_puresky.hdr
  insertSetCreatureBones=insert-sets/creature-bones.obj.z insertSetEyes=insert-sets/eyes.obj.z
  insertSetEarsAndFins=insert-sets/ears-and-fins.obj.z insertSetHardSurfaceBits=insert-sets/hard-surface-bits.obj.z)
list(TRANSFORM embedded REPLACE "=" "=${CMAKE_CURRENT_SOURCE_DIR}/assets/")
list(TRANSFORM lazy REPLACE "=" "=${CMAKE_CURRENT_SOURCE_DIR}/assets/")
set(made ${CMAKE_CURRENT_BINARY_DIR}/generated)
file(MAKE_DIRECTORY ${made} ${SCULPT_OUT}/assets)
execute_process(COMMAND ${CMAKE_COMMAND} -DOUT=${made}/Embedded.cpp "-DLAZY=" "-DFILES=${embedded}" -P ${CMAKE_CURRENT_SOURCE_DIR}/cmake/EmbedFile.cmake COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND ${CMAKE_COMMAND} -DOUT=${made}/Beside.cpp "-DLAZY=${SCULPT_OUT}/assets" "-DFILES=${lazy}" -P ${CMAKE_CURRENT_SOURCE_DIR}/cmake/EmbedFile.cmake COMMAND_ERROR_IS_FATAL ANY)
file(WRITE ${made}/StudioBuild.cpp "namespace sf { const char* builtInStudioProfile() { return \"\"; } }\n")
set_source_files_properties(${made}/Embedded.cpp ${made}/Beside.cpp PROPERTIES SKIP_PRECOMPILE_HEADERS ON)

# --- The module
set(third third_party/xatlas/xatlas.cpp third_party/mikktspace/mikktspace.c third_party/tinyexr/tinyexr_impl.cpp third_party/ufbx/ufbx.c third_party/zstd/lib/zstddeclib.c)
add_executable(sculpt-engine ${sources} ${third} ${made}/Embedded.cpp ${made}/Beside.cpp ${made}/StudioBuild.cpp)
set_target_properties(sculpt-engine PROPERTIES SUFFIX ".mjs" RUNTIME_OUTPUT_DIRECTORY ${SCULPT_OUT})
target_include_directories(sculpt-engine PRIVATE src)
target_include_directories(sculpt-engine SYSTEM PRIVATE third_party/glm third_party/stb third_party/ufbx third_party/xatlas third_party/mikktspace third_party/tinyexr third_party/zstd/lib)
file(STRINGS ${CMAKE_CURRENT_SOURCE_DIR}/../package.json version REGEX "^  \"version\":")
string(REGEX REPLACE ".*: \"([^\"]+)\".*" "\\1" version "${version}")
target_compile_definitions(sculpt-engine PRIVATE GLM_FORCE_XYZW_ONLY GLM_ENABLE_EXPERIMENTAL SF_MAC_SELF_UPDATE=0 SF_HAVE_ZSTD_DECODER SCULPTFORGE_VERSION="${version}")
# (the same model on every machine: no contracted or reordered floating point)
set(common -msimd128 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm $<$<BOOL:${SCULPT_THREADS}>:-pthread>)
# (and none with the folders of whoever built it inside)
target_compile_options(sculpt-engine PRIVATE ${common} -ffp-contract=off -fno-fast-math -ffile-prefix-map=${CMAKE_CURRENT_SOURCE_DIR}/=)
set_source_files_properties(${third} PROPERTIES COMPILE_OPTIONS "-w")
set_source_files_properties(third_party/xatlas/xatlas.cpp PROPERTIES COMPILE_OPTIONS "-w;-includestdlib.h$<$<NOT:$<BOOL:${SCULPT_THREADS}>>:;-DXA_MULTITHREADED=0>")
target_link_options(sculpt-engine PRIVATE ${common} --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=node -sNODERAWFS=1
  # Without a limit the functions that list the commands all end up in one of 380 KB, and Node spends half a second on it.
  -sBINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=2000
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=134217728 -sMAXIMUM_MEMORY=4294967296 -sMALLOC=mimalloc -sSTACK_SIZE=4194304
  -sEXPORTED_FUNCTIONS=_sculpt_call,_malloc,_free -sEXPORTED_RUNTIME_METHODS=UTF8ToString,stringToNewUTF8,HEAPU8 -sFORCE_FILESYSTEM=1 -Wno-pthreads-mem-growth
  -Wl,-Map=${CMAKE_CURRENT_BINARY_DIR}/sculpt-engine.map)
if(SCULPT_THREADS)
  target_link_options(sculpt-engine PRIVATE -sDEFAULT_PTHREAD_STACK_SIZE=2097152 -sPTHREAD_POOL_SIZE_STRICT=0
    "-sPTHREAD_POOL_SIZE=Math.min(require('os').availableParallelism(),12)")
endif()
