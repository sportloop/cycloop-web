import { getWorld } from "../island";
import { polar } from "../roads/ashcrownPlan";
import { isSnowy, snowCover, snowLineAt } from "../snow";
import { ashcrownPath, ashcrownSnowbankKeepOut } from "../../render/mainland/ashcrown";
import { sampleAsh } from "../../render/mainland/ashcrown/path";
import { ACT } from "../roads/ashcrownPlan";

describe("Ashcrown snow", () => {
  it("sits lower on the north face than the south, none far away", () => {
    const at = (deg: number) => snowLineAt(...polar(deg, 1500));
    expect(Math.abs(at(90) - 1050)).toBeLessThan(40);
    expect(Math.abs(at(-90) - 770)).toBeLessThan(40);
    expect(at(0)).toBeGreaterThan(880);
    expect(at(180)).toBeGreaterThan(880);
    expect(snowLineAt(...polar(0, 6000))).toBe(Infinity);
    expect(snowLineAt(0, 0)).toBe(Infinity);
  });

  it("is deterministic and sheds snow on cliffs", () => {
    const [x, z] = polar(-120, 900);
    expect(snowCover(x, z, 1300)).toBe(snowCover(x, z, 1300));
    expect(snowCover(x, z, 1300)).toBeCloseTo(1);
    expect(snowCover(x, z, 1300, 2)).toBeLessThan(0.2);
    expect(snowCover(x, z, 500)).toBe(0);
  });

  it("the Ridge Tunnel goes in in summer and comes out in snow", () => {
    const route = getWorld().routes.find((r) => r.id === "ashcrown-loop")!;
    const cover = (at: number) => {
      const s = route.sample(at);
      return snowCover(s.x, s.z, s.y);
    };
    expect(cover(10180)).toBe(0); // entrance, NE, ~726 m
    expect(cover(11300)).toBeGreaterThan(0.5); // just past the exit, N, ~816 m
    expect(cover(15000)).toBeGreaterThan(0.95); // the Wall
    expect(cover(3000)).toBe(0); // south foot
  });

  it("isSnowy: cold-weather dress on the snow and a little under it, not below", () => {
    const [x, z] = polar(90, 1500);
    const line = snowLineAt(x, z);
    expect(isSnowy(x, z, line + 100)).toBe(true);
    expect(isSnowy(x, z, line - 30)).toBe(true);
    expect(isSnowy(x, z, line - 120)).toBe(false);
    expect(isSnowy(0, 0, 3000)).toBe(false);
  });

  it("exposes the Wall's snow-bank band as a crowd keep-out", () => {
    const world = getWorld();
    const P = ashcrownPath(world)!;
    const out = ashcrownSnowbankKeepOut(world);
    let wall = 0;
    for (let s = 0; s < P.summitS; s += 97) {
      const S = sampleAsh(P, s);
      if (S.part !== 0 || S.act !== ACT.wall) continue;
      const at = (lat: number): [number, number] => [S.x - S.tz * lat, S.z + S.tx * lat];
      if (!out(...at(S.half + 1.45))) continue; // a hairpin
      wall += 1;
      expect(out(...at(-S.half - 1.45))).toBe(true);
      expect(out(...at(0))).toBe(false);
      expect(out(...at(S.half + 6))).toBe(false);
    }
    expect(wall).toBeGreaterThan(3);
  });
});
