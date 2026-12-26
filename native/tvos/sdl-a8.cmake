# SDL's Metal GPU driver on the Apple TV HD (A8): run as SDL3's PATCH_COMMAND, for tvOS only
# (native/CMakeLists.txt), in SDL's source directory.
#
# SDL refuses a GPU below MTLGPUFamilyApple3 (A9). The A8 is Apple2, and SDL calls three things
# an Apple2 GPU does not have on the paths this game takes, each of them asking for what is so
# without the call:
#   - a base instance (every draw names one, and the game's is always 0);
#   - a comparison function (every sampler gets one, and the game's compare nothing);
#   - a depth clip mode (every pipeline sets one, and the game's is always clipping, which an
#     encoder starts with: `enable_depth_clip` in host/main.c).
# So: those only when asked for something else, and the A8 let in. The first two are in Apple's
# Metal Feature Set Tables; the third the tvOS Simulator's Metal validation found, whose GPU is
# Apple2 as well — run it there after touching any of this (native/README.md, "Apple TV").
# What an A8 still cannot do through SDL (indexed and indirect draws, a base instance,
# comparison samplers, depth clamping) the host never does; its largest texture, 8192 px
# against 16384, is `make_texture`'s to keep to (host/main.c).
#
# Each edit must find exactly the text it replaces, or the build stops: a new SDL is looked at
# again, not patched blindly. Running it on a patched tree changes nothing.
set(file "${CMAKE_CURRENT_SOURCE_DIR}/src/gpu/metal/SDL_gpu_metal.m")
file(READ "${file}" src)

function(edit from to)
  string(FIND "${src}" "${to}" done)
  if(NOT done EQUAL -1)
    return()
  endif()
  string(FIND "${src}" "${from}" first)
  string(FIND "${src}" "${from}" last REVERSE)
  if(first EQUAL -1 OR NOT first EQUAL last)
    message(FATAL_ERROR "native/tvos/sdl-a8.cmake: SDL_gpu_metal.m does not have exactly one of:\n${from}")
  endif()
  string(REPLACE "${from}" "${to}" src "${src}")
  set(src "${src}" PARENT_SCOPE)
endfunction()

edit("hasHardwareSupport = [device supportsFamily:MTLGPUFamilyApple3];"
     "hasHardwareSupport = [device supportsFamily:MTLGPUFamilyApple2]; /* ff4e: the A8 */")

edit("        [metalCommandBuffer->renderEncoder
            drawPrimitives:SDLToMetal_PrimitiveType[primitiveType]
               vertexStart:firstVertex
               vertexCount:numVertices
             instanceCount:numInstances
              baseInstance:firstInstance];"
     "        if (firstInstance == 0) { /* ff4e: no base instance on the A8 */
            [metalCommandBuffer->renderEncoder
                drawPrimitives:SDLToMetal_PrimitiveType[primitiveType]
                   vertexStart:firstVertex
                   vertexCount:numVertices
                 instanceCount:numInstances];
            return;
        }
        [metalCommandBuffer->renderEncoder
            drawPrimitives:SDLToMetal_PrimitiveType[primitiveType]
               vertexStart:firstVertex
               vertexCount:numVertices
             instanceCount:numInstances
              baseInstance:firstInstance];")

edit("        samplerDesc.compareFunction = (createinfo->enable_compare) ? SDLToMetal_CompareOp[createinfo->compare_op] : MTLCompareFunctionAlways;"
     "        if (createinfo->enable_compare) { /* ff4e: no comparison samplers on the A8 */
            samplerDesc.compareFunction = SDLToMetal_CompareOp[createinfo->compare_op];
        }")

edit("        [metalCommandBuffer->renderEncoder setDepthClipMode:SDLToMetal_DepthClipMode(pipeline->rasterizerState.enable_depth_clip)];"
     "        if (!pipeline->rasterizerState.enable_depth_clip) { /* ff4e: no depth clip mode on the A8 */
            [metalCommandBuffer->renderEncoder setDepthClipMode:SDLToMetal_DepthClipMode(false)];
        }")

file(WRITE "${file}" "${src}")
