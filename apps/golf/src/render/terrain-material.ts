/**
 * The terrain material: vertex colours from the baked mesh, one directional
 * sun, ambient sky light, fairway mowing stripes, a little grain, and distance
 * haze toward the horizon.
 *
 * This is an RMSL `NodeMaterial`, so every line is a node graph — there is no
 * raw GLSL here.
 */

import { and, float, select, vec3, vec4 } from "@random-mesh/rmsl";
import type { Node, UniformNode } from "@random-mesh/rmsl";
import type { Builder } from "@random-mesh/rmsl/scene";
import { NodeMaterial, Side, type Scene } from "@random-mesh/rmsl/scene";

export class TerrainMaterial extends NodeMaterial {
  fogColor: [number, number, number] = [0.66, 0.8, 0.9];
  fogStart = 190;
  fogEnd = 520;
  sunDirection: [number, number, number] = [0.45, 0.78, 0.42];
  sunColour: [number, number, number] = [1.0, 0.93, 0.78];
  ambientColour: [number, number, number] = [0.34, 0.4, 0.44];

  private fogColorUniform?: UniformNode<"vec3">;
  private fogStartUniform?: UniformNode<"float">;
  private fogEndUniform?: UniformNode<"float">;
  private sunDirectionUniform?: UniformNode<"vec3">;
  private sunColourUniform?: UniformNode<"vec3">;
  private ambientUniform?: UniformNode<"vec3">;

  constructor() {
    super();
    this.side = Side.DoubleSide;
  }

  protected override setup(b: Builder, _scene: Scene): void {
    void b.attribute("colour", "vec4");
    void b.varying("vColour", "vec4");

    this.fogColorUniform = b.materialUniform(
      "fogColour",
      "vec3",
      () => this.fogColor,
    );
    this.fogStartUniform = b.materialUniform(
      "fogStart",
      "float",
      () => this.fogStart,
    );
    this.fogEndUniform = b.materialUniform(
      "fogEnd",
      "float",
      () => this.fogEnd,
    );
    this.sunDirectionUniform = b.materialUniform(
      "sunDirection",
      "vec3",
      () => this.sunDirection,
    );
    this.sunColourUniform = b.materialUniform(
      "sunColour",
      "vec3",
      () => this.sunColour,
    );
    this.ambientUniform = b.materialUniform(
      "ambientColour",
      "vec3",
      () => this.ambientColour,
    );
  }

  protected override buildVertexBody(b: Builder): Node<"vec4"> {
    const colour = b.attribute("colour", "vec4");
    b.varying("vColour", "vec4").assign(colour);

    const world = b.modelMatrix.mul(vec4(b.position, 1));
    b.positionWorld.assign(world.xyz);
    b.normalWorld.assign(b.normalMatrix.mul(b.normal).normalize());
    return b.projectionMatrix.mul(b.viewMatrix.mul(world));
  }

  protected override buildFragmentBody(b: Builder): Node<"vec4"> {
    const colour = b.varying("vColour", "vec4").toVar();
    const normal = b.normalWorld.normalize();
    const world = b.positionWorld.toVar();
    const sunDir = this.sunDirectionUniform!;
    const sunColour = this.sunColourUniform!;
    const ambient = this.ambientUniform!;

    const diffuse = normal.dot(sunDir.normalize()).max(float(0));
    const light = ambient.add(sunColour.mul(diffuse));

    // Fairway alpha is surface id 1 / 10, so the stripes mask to the short grass.
    const fairway = and(
      colour.w.greaterThan(float(0.085)),
      colour.w.lessThan(float(0.125)),
    );
    const stripe = world.z.mul(0.43).sin().mul(float(0.05)).add(float(1));
    const albedo = vec3(colour.x, colour.y, colour.z).mul(
      select(fairway, stripe, float(1)),
    );

    // A cheap hash of world position keeps big flat colours from banding.
    const grain = world.x
      .mul(12.9898)
      .add(world.z.mul(78.233))
      .sin()
      .mul(0.5)
      .add(0.5)
      .mul(0.035)
      .add(0.982);
    const lit = albedo.mul(light).mul(grain);

    const distance = world.sub(b.cameraPosition).length();
    const fog = distance
      .smoothstep(this.fogStartUniform!, this.fogEndUniform!)
      .min(1);
    return vec4(lit.mix(this.fogColorUniform!, fog), 1);
  }
}
