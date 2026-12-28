cmake_minimum_required(VERSION 3.28)

# The Apple TV app needs tvOS 17, so every Apple TV with an App Store since 2015 can run it:
# the two that stop at tvOS 26 — the Apple TV HD (A8) and the 4K 1st generation (A10X) — too.
# The HD's GPU is one SDL's Metal driver refuses (it asks for an A9), so the tvOS build patches
# SDL to take it: native/tvos/sdl-a8.cmake says what an A8 lacks and why the game never needs
# it. No Apple TV can be left out but by the OS version (tvOS has no device capability that
# separates them), so a floor of 26 or lower always lets the HD install the app: do not drop
# the patch without raising this. The one place this number lives: native/tvos/build.mjs reads
# it from here, and checks the installed tvOS SDK is new enough before building anything. Set
# before project(): it is the toolchain's deployment target, and Xcode turns it into the app's
# MinimumOSVersion.
set(FF4E_TVOS_DEPLOYMENT_TARGET 17.0)
if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  if(NOT CMAKE_OSX_DEPLOYMENT_TARGET)
    set(CMAKE_OSX_DEPLOYMENT_TARGET ${FF4E_TVOS_DEPLOYMENT_TARGET} CACHE STRING "" FORCE)
  elseif(CMAKE_OSX_DEPLOYMENT_TARGET VERSION_LESS FF4E_TVOS_DEPLOYMENT_TARGET)
    message(FATAL_ERROR "tvOS ${CMAKE_OSX_DEPLOYMENT_TARGET} is below the app's floor, tvOS "
      "${FF4E_TVOS_DEPLOYMENT_TARGET} (see above).")
  endif()
endif()

project(ff4e_native C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_EXTENSIONS ON) # statement expressions in the argument helpers

# The Apple TV app is this same project, configured for tvOS with the Xcode generator
# (native/tvos/build.mjs): one list of sources and one set of pinned dependencies for every
# platform, and an Xcode project for what only Xcode does — signing, the asset catalog,
# `xcodebuild archive`. Set before any target exists: the dependencies' static libraries are
# not installed into an archive, only the app is.
if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  # Build against an SDK that knows the deployment target, or say what to install.
  execute_process(COMMAND xcrun --sdk ${CMAKE_OSX_SYSROOT} --show-sdk-version
    OUTPUT_VARIABLE TVOS_SDK_VERSION OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
  if(NOT TVOS_SDK_VERSION OR TVOS_SDK_VERSION VERSION_LESS CMAKE_OSX_DEPLOYMENT_TARGET)
    message(FATAL_ERROR "The installed tvOS SDK (${CMAKE_OSX_SYSROOT}: '${TVOS_SDK_VERSION}') is older "
      "than the app's deployment target, tvOS ${CMAKE_OSX_DEPLOYMENT_TARGET}. Install an Xcode with the "
      "tvOS ${CMAKE_OSX_DEPLOYMENT_TARGET} SDK (and its tvOS Simulator runtime: xcodebuild -downloadPlatform tvOS).")
  endif()
  set(CMAKE_XCODE_ATTRIBUTE_SKIP_INSTALL YES)
  set(CMAKE_XCODE_ATTRIBUTE_TARGETED_DEVICE_FAMILY 3)
  set(CMAKE_XCODE_ATTRIBUTE_ENABLE_BITCODE NO)
  # Debug information in the Release build, every target's (SDL and QuickJS too), so the
  # archive carries a dSYM of the app (`dwarf-with-dsym`, on the app below) and App Store
  # Connect can symbolicate a crash. Without -g in the flags CMake writes "Generate Debug
  # Symbols: NO" and Xcode makes no dSYM ("Upload Symbols Failed", TestFlight build 1). The
  # app itself ships stripped, as before: the symbols go to the dSYM only. The libraries are
  # not: an archive strips each one's debug symbols before the app links it, and the dSYM
  # would then have no SDL, QuickJS, FreeType or libwebp in it — where a crash most likely is.
  string(APPEND CMAKE_C_FLAGS_RELEASE " -g")
  set(CMAKE_XCODE_ATTRIBUTE_STRIP_INSTALLED_PRODUCT NO)
endif()

include(FetchContent)
# QuickJS-ng, pinned. Built from source so the same engine builds for macOS, tvOS and
# Windows/Xbox (it is CI-tested with MSVC) instead of depending on a host package.
# v0.17.0, by the commit the tag points to and the archive's SHA-256: a tag can be moved.
FetchContent_Declare(quickjs
  URL https://github.com/quickjs-ng/quickjs/archive/6d46d07d04041b40f4f49eaa7fdebe44c314c699.tar.gz
  URL_HASH SHA256=a62cf1ff7d6d2f82b90a2d247a57e9eb56b81c03feb1f372a53923426e358cb0
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  EXCLUDE_FROM_ALL)
FetchContent_MakeAvailable(quickjs)

# SDL3 and libwebp are pinned too, from their official release tarballs, so the pixels
# compare.mjs checks cannot move with whatever a package manager installs that day. These
# are the versions the 72-room parity was measured on (SDL 3.4.20, libwebp 1.6.0). Both are
# built static: one binary, nothing to install beside it on tvOS or Xbox later.
set(SDL_SHARED OFF CACHE BOOL "" FORCE)
set(SDL_STATIC ON CACHE BOOL "" FORCE)
set(SDL_TEST_LIBRARY OFF CACHE BOOL "" FORCE)
set(SDL_TESTS OFF CACHE BOOL "" FORCE)
set(SDL_EXAMPLES OFF CACHE BOOL "" FORCE)
# tvOS alone builds SDL patched, for the Apple TV HD; every other platform the release as it is.
set(SDL_PATCH "")
if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  # The script's hash is there so that a changed script runs again: CMake compares the command only.
  file(SHA256 ${CMAKE_CURRENT_SOURCE_DIR}/tvos/sdl-a8.cmake SDL_PATCH_HASH)
  set(SDL_PATCH PATCH_COMMAND ${CMAKE_COMMAND} -D REVISION=${SDL_PATCH_HASH} -P ${CMAKE_CURRENT_SOURCE_DIR}/tvos/sdl-a8.cmake)
endif()
FetchContent_Declare(SDL3
  URL https://github.com/libsdl-org/SDL/releases/download/release-3.4.20/SDL3-3.4.20.tar.gz
  URL_HASH SHA256=f3bb06f55bed9557227a700af2ea62e49497ebdf58037732a731a5fb3ef8581f
  ${SDL_PATCH}
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  EXCLUDE_FROM_ALL)

# Only the decoder is linked; the tools and the encoder-side libraries are not built.
foreach(opt ANIM_UTILS CWEBP DWEBP GIF2WEBP IMG2WEBP VWEBP WEBPINFO LIBWEBPMUX WEBPMUX EXTRAS)
  set(WEBP_BUILD_${opt} OFF CACHE BOOL "" FORCE)
endforeach()
FetchContent_Declare(libwebp
  URL https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz
  URL_HASH SHA256=e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  EXCLUDE_FROM_ALL)
FetchContent_MakeAvailable(SDL3 libwebp)

# FreeType rasterises the subtitle glyphs (native/host/text.c). Not stb_truetype: the
# subtitle faces are VARIABLE fonts drawn at weight 500, and stb_truetype renders only a
# font's default instance (Mulish's is 200, a hairline). FreeType applies the weight axis
# (gvar/HVAR), and its stroker draws the subtitle outline. Built without its optional
# dependencies: the four faces are plain TrueType, read from memory.
foreach(opt ZLIB BZIP2 PNG HARFBUZZ BROTLI)
  set(FT_DISABLE_${opt} ON CACHE BOOL "" FORCE)
endforeach()
# And on tvOS without Apple's HVF fonts, which none of ours is: FreeType asks its HVF driver
# about every face first, and its check that the system has HVF (tvOS 18.4) names macOS and
# iOS only, so on an older tvOS it would take the missing functions to be there.
if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  set(FT_DISABLE_HVF ON CACHE BOOL "" FORCE)
endif()
FetchContent_Declare(freetype
  # The project's two release sites, tried in turn; the hash is the same file's.
  URL https://download.savannah.gnu.org/releases/freetype/freetype-2.15.0.tar.xz
      https://downloads.sourceforge.net/project/freetype/freetype2/2.15.0/freetype-2.15.0.tar.xz
  URL_HASH SHA256=93cd47eb719c325107f2d3cf087d06299e944c3b48a40b55537302304dea1dd5
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  EXCLUDE_FROM_ALL)
FetchContent_MakeAvailable(freetype)

if(ANDROID)
  # Android TV (native/README.md, "Android TV"): SDL GPU's Vulkan driver, so SPIR-V. The shaders
  # are host/shaders.glsl — shaders.metal's twin — compiled here, one module per entry point,
  # by the NDK's own glslc, and embedded: SHADERS_SPIRV, a table main.c looks entries up in.
  set(SHADER_SRC ${CMAKE_CURRENT_SOURCE_DIR}/host/shaders.glsl)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${SHADER_SRC})
  file(GLOB GLSLC_HINTS "${ANDROID_NDK}/shader-tools/*")
  find_program(GLSLC glslc HINTS ${GLSLC_HINTS} REQUIRED)
  set(SPIRV_H "")
  set(SPIRV_TABLE "")
  foreach(entry vs_rect:vert vs_full:vert vs_surf:vert fs_fill:frag fs_bg:frag fs_sprite:frag
                fs_disint:frag fs_mirror:frag fs_present:frag fs_overlay:frag fs_surf:frag)
    string(REPLACE ":" ";" parts ${entry})
    list(GET parts 0 name)
    list(GET parts 1 stage)
    string(TOUPPER ${name} define)
    set(spv ${CMAKE_CURRENT_BINARY_DIR}/spirv/${name}.spv)
    file(MAKE_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR}/spirv)
    execute_process(COMMAND ${GLSLC} -fshader-stage=${stage} -D${define} -O --target-env=vulkan1.0 -o ${spv} ${SHADER_SRC}
      RESULT_VARIABLE rc ERROR_VARIABLE out)
    if(NOT rc EQUAL 0)
      message(FATAL_ERROR "glslc could not compile ${name} from ${SHADER_SRC}:\n${out}")
    endif()
    file(READ ${spv} hex HEX)
    string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," bytes "${hex}")
    # _Alignas(4): Vulkan reads the code as 32-bit words (VkShaderModuleCreateInfo.pCode).
    string(APPEND SPIRV_H "static _Alignas(4) const unsigned char SPV_${name}[] = {${bytes}};\n")
    string(APPEND SPIRV_TABLE "  {\"${name}\", SPV_${name}, sizeof SPV_${name}},\n")
  endforeach()
  file(WRITE ${CMAKE_CURRENT_BINARY_DIR}/shaders_spirv.h "${SPIRV_H}static const struct { const char *entry; const unsigned char *code; size_t size; } SHADERS_SPIRV[] = {\n${SPIRV_TABLE}};\n")
else()
  # The Metal shaders are compiled at runtime by SDL from MSL source, embedded here.
  set(SHADER_SRC ${CMAKE_CURRENT_SOURCE_DIR}/host/shaders.metal)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${SHADER_SRC})
  file(READ ${SHADER_SRC} SHADER_HEX HEX)
  string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," SHADER_BYTES "${SHADER_HEX}")
  file(WRITE ${CMAKE_CURRENT_BINARY_DIR}/shaders_msl.h "static const char SHADERS_MSL[] = {${SHADER_BYTES} 0x00};\n")
endif()

# Sound: the mixer (host/audio.c) and the platform's AAC decoder — Audio Toolbox on Apple
# platforms (host/audio_decode_apple.c), MediaCodec on Android (host/media_android.c); Media
# Foundation would take its place on Windows. Movies: the player (host/movie.c) over the
# platform's decoder (host/movie.h) — AVFoundation on Apple platforms (host/movie_apple.m,
# Objective-C with ARC), MediaCodec on Android (host/media_android.c); Media Foundation on Windows.
if(ANDROID)
  # Android TV: the host is the shared library SDL's Java activity loads (TvActivity.java,
  # `main`), its decoders the NDK's (host/media_android.c), its store the ordinary file in
  # the app's own storage. SDL is linked whole: its JNI entry points (JNI_OnLoad and every
  # native method SDLActivity calls) are referenced by nothing in the host, and would
  # otherwise be left out of the library.
  add_library(ff4e-native SHARED host/main.c host/text.c host/audio.c host/media_android.c
    host/movie.c host/store.c)
  # Linked as C++: SDL's Android HID support (hidapi/android/hid.cpp) needs the C++ runtime.
  enable_language(CXX)
  set_target_properties(ff4e-native PROPERTIES OUTPUT_NAME main LINKER_LANGUAGE CXX)
  target_link_libraries(ff4e-native PRIVATE "$<LINK_LIBRARY:WHOLE_ARCHIVE,SDL3::SDL3-static>"
    android log mediandk)
else()
  enable_language(OBJC)
  # The store: tvOS keeps it in NSUserDefaults and iCloud (host/store.c over host/store_apple.m,
  # Foundation, ARC); a Mac stands in with files under --tv-store DIR.
  add_executable(ff4e-native host/main.c host/text.c host/audio.c host/audio_decode_apple.c
    host/movie.c host/movie_apple.m host/store.c host/store_apple.m)
  set_source_files_properties(host/movie_apple.m host/store_apple.m PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
  target_link_libraries(ff4e-native PRIVATE SDL3::SDL3-static)
endif()
target_include_directories(ff4e-native PRIVATE ${CMAKE_CURRENT_BINARY_DIR} ${libwebp_SOURCE_DIR}/src)
target_link_libraries(ff4e-native PRIVATE qjs webpdecoder freetype)
if(APPLE)
  target_link_libraries(ff4e-native PRIVATE "-framework AudioToolbox" "-framework CoreFoundation"
    "-framework AVFoundation" "-framework CoreMedia" "-framework CoreVideo" "-framework Foundation")
endif()

# The Apple TV app (native/README.md, "Apple TV"): the host as an app bundle, with its
# Info.plist, entitlements (iCloud key-value storage) and asset catalog (native/tvos/), the remote's absolute d-pad shim, and the game
# — the bundle and the assets native/tvos/stage.mjs picked — copied in after the link, before
# Xcode signs the app.
if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  set(FF4E_TVOS_STAGE "${CMAKE_CURRENT_SOURCE_DIR}/build/tvos/bundle" CACHE PATH "the staged game (native/tvos/stage.mjs)")
  set(FF4E_VERSION "1.0" CACHE STRING "CFBundleShortVersionString")
  set(FF4E_BUILD "1" CACHE STRING "CFBundleVersion: the tvOS platform's own build number")
  set(TVOS_ASSETS ${CMAKE_CURRENT_SOURCE_DIR}/tvos/Assets.xcassets)
  target_sources(ff4e-native PRIVATE host/platform_tvos.m ${TVOS_ASSETS})
  set_source_files_properties(host/platform_tvos.m PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
  set_source_files_properties(${TVOS_ASSETS} PROPERTIES MACOSX_PACKAGE_LOCATION Resources)
  # Something newer than the deployment target, used without `@available`, is null on an older
  # Apple TV and crashes there, at launch as like as not: an error, not a warning.
  target_compile_options(ff4e-native PRIVATE -Werror=unguarded-availability-new)
  target_link_libraries(ff4e-native PRIVATE "-framework GameController" "-framework UIKit")
  set_target_properties(ff4e-native PROPERTIES
    MACOSX_BUNDLE TRUE
    OUTPUT_NAME "FishFillets"
    MACOSX_BUNDLE_INFO_PLIST ${CMAKE_CURRENT_SOURCE_DIR}/tvos/Info.plist
    XCODE_ATTRIBUTE_PRODUCT_NAME "FishFillets"
    XCODE_ATTRIBUTE_PRODUCT_BUNDLE_IDENTIFIER "io.github.ff4e.fishfillets4ever"
    XCODE_ATTRIBUTE_MARKETING_VERSION "${FF4E_VERSION}"
    XCODE_ATTRIBUTE_CURRENT_PROJECT_VERSION "${FF4E_BUILD}"
    XCODE_ATTRIBUTE_ASSETCATALOG_COMPILER_APPICON_NAME "App Icon & Top Shelf Image"
    XCODE_ATTRIBUTE_CODE_SIGN_STYLE Automatic
    XCODE_ATTRIBUTE_CODE_SIGN_ENTITLEMENTS "${CMAKE_CURRENT_SOURCE_DIR}/tvos/FishFillets.entitlements"
    XCODE_ATTRIBUTE_SKIP_INSTALL NO
    XCODE_ATTRIBUTE_INSTALL_PATH "$(LOCAL_APPS_DIR)"
    XCODE_ATTRIBUTE_DEBUG_INFORMATION_FORMAT "dwarf-with-dsym"
    # The app's own -g (above), stated: CMake reads it from the flags of the app's link
    # language, Objective-C here, whose Release flags have none.
    XCODE_ATTRIBUTE_GCC_GENERATE_DEBUGGING_SYMBOLS YES
    XCODE_ATTRIBUTE_STRIP_INSTALLED_PRODUCT YES
    # And the dSYM where an archive collects it: CMake pins the products to its own build
    # tree (CONFIGURATION_BUILD_DIR), which `xcodebuild archive` does not look in, so the dSYM
    # went beside the app there and the archive's dSYMs folder stayed empty. SYMROOT is the
    # archive's products folder during an archive, CMake's elsewhere.
    XCODE_ATTRIBUTE_DWARF_DSYM_FOLDER_PATH "$(SYMROOT)/$(CONFIGURATION)$(EFFECTIVE_PLATFORM_NAME)")
  add_custom_command(TARGET ff4e-native POST_BUILD
    COMMAND /bin/sh ${CMAKE_CURRENT_SOURCE_DIR}/tvos/copy-bundle.sh ${FF4E_TVOS_STAGE}
    VERBATIM)
endif()
