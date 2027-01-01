/* Cut-soil strata: a material patch shared by the main micro-realm tile and
   its fourth-entry preview. Horizon hues are adjacent and merge through wide
   soft transitions; the main depth cue is wetness — freshly exposed upper
   soil reads darker, the lower dry soil stays lighter. The top grass skin is
   a separate material and is unaffected. */
export function applySoilStrata(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float vSoilY;\nvarying float vSoilWavy;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 mrSoilWorld = modelMatrix * vec4(transformed, 1.0);
      vSoilY = mrSoilWorld.y;
      vSoilWavy = sin(mrSoilWorld.x * 1.37 + mrSoilWorld.z * 0.67) * 0.65
                + sin(mrSoilWorld.x * 3.31 - mrSoilWorld.z * 0.83 + 1.7) * 0.35;
    `);

    shader.fragmentShader = 'varying float vSoilY;\nvarying float vSoilWavy;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float mrWave = vSoilWavy * 0.040;
      float mrY = vSoilY + mrWave;

      // Five neighbouring earth hues (linear RGB), from the deep cool mineral
      // layer up through grey colluvium, clay, iron subsoil and root humus.
      // Each hand-off spans ~0.32 m, so these read as moisture zones rather
      // than drawn lines.
      vec3 mrBand = vec3(0.198, 0.209, 0.178);                        // deep   #7b7e75
      mrBand = mix(mrBand, vec3(0.235, 0.209, 0.153), smoothstep(-2.96, -2.64, mrY)); // grey #857e6d
      mrBand = mix(mrBand, vec3(0.292, 0.198, 0.117), smoothstep(-2.36, -2.04, mrY)); // clay #937b60
      mrBand = mix(mrBand, vec3(0.242, 0.136, 0.084), smoothstep(-1.64, -1.32, mrY)); // iron #876752
      mrBand = mix(mrBand, vec3(0.188, 0.127, 0.082), smoothstep(-1.04, -0.72, mrY)); // top  #786451

      // Wetness is the primary depth cue: the upper soil is darker, the
      // lower soil lighter. A slow mottle breaks up the gradient instead of
      // adding a second boundary line.
      float mrWet = smoothstep(-3.05, -0.30, mrY);
      float mrDamp = 0.5 + 0.5 * vSoilWavy;
      mrBand *= mix(0.94, 0.72, mrWet);
      mrBand *= 1.0 - 0.045 * mrDamp * mrWet;

      // Recolour with the texture's luminance so the grains and root marks
      // remain visible while the horizon hue stays soft.
      float mrLum = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0001);
      vec3 mrRecolor = mrBand * (0.55 + 1.90 * mrLum);
      diffuseColor.rgb = mix(diffuseColor.rgb, mrRecolor, 0.76);
    `);
  };
  material.needsUpdate = true;
  return material;
}
