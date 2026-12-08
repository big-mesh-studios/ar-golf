/**
 * Pond water: translucent, rippled by a time uniform, brighter at grazing
 * angles, and faded into the same horizon haze as the terrain so a pond reads
 * as part of the landscape rather than a blue disc dropped on it.
 */

import { float, mix, vec3, vec4 } from "@random-mesh/rmsl";
import type { Node, UniformNode } from "@random-mesh/rmsl";
import type { Builder } from "@random-mesh/rmsl/scene";
import { NodeMaterial, Side, type Scene } from "@random-mesh/rmsl/scene";

export class WaterMaterial extends NodeMaterial {
  time = 0;
  fogColor: [number, number, number] = [0.66, 0.8, 0.9];
  fogStart = 190;
  fogEnd = 520;
  sunColour: [number, number, number] = [1.0, 0.95, 0.82];

  private timeUniform?: UniformNode<"float">;
  private fogColorUniform?: UniformNode<"vec3">;
  private fogStartUniform?: UniformNode<"float">;
  private fogEndUniform?: UniformNode<"float">;
  private sunUniform?: UniformNode<"vec3">;

  constructor() {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.side = Side.DoubleSide;
  }

  protected override setup(b: Builder, _scene: Scene): void {
    this.timeUniform = b.materialUniform("uTime", "float", () => this.time);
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
    this.sunUniform = b.materialUniform(
      "sunColour",
      "vec3",
      () => this.sunColour,
    );
  }

  protected override buildVertexBody(b: Builder): Node<"vec4"> {
    const world = b.modelMatrix.mul(vec4(b.position, 1));
    b.positionWorld.assign(world.xyz);
    b.normalWorld.assign(b.normalMatrix.mul(b.normal).normalize());
    return b.projectionMatrix.mul(b.viewMatrix.mul(world));
  }

  protected override buildFragmentBody(b: Builder): Node<"vec4"> {
    const world = b.positionWorld.toVar();
    const time = this.timeUniform!;
    const waveX = world.x.mul(0.55).add(time.mul(1.7)).sin().mul(0.055);
    const waveZ = world.z.mul(0.43).sub(time.mul(1.25)).cos().mul(0.055);
    const normal = b.normalWorld
      .normalize()
      .add(vec3(waveX, 0, waveZ))
      .normalize();

    const view = b.cameraPosition.sub(world).normalize();
    const fresnel = float(1)
      .sub(normal.dot(view).abs())
      .max(float(0))
      .pow(float(2.2));

    const deep = vec3(0.055, 0.2, 0.23);
    const shallow = vec3(0.18, 0.48, 0.48);
    const sky = vec3(0.62, 0.78, 0.86);
    const body = mix(deep, shallow, world.y.mul(0.12).add(0.35).min(1));
    const colour = mix(body, sky, fresnel.mul(0.72)).mul(this.sunUniform!);

    const distance = world.sub(b.cameraPosition).length();
    const fog = distance
      .smoothstep(this.fogStartUniform!, this.fogEndUniform!)
      .min(1);
    return vec4(mix(colour, this.fogColorUniform!, fog), 0.82);
  }
}
