import { COAST_PROPS } from "./coast-extra";
import { COUNTRY_EXTRA_PROPS } from "./country-extra";
import { COUNTRYSIDE_PROPS } from "./countryside";
import { FARMSTEAD_PROPS } from "./farmstead";
import { HARBOUR_PROPS } from "./harbour";
import { LANDMARK_PROPS } from "./landmarks";
import { STREET_LAMP_PROPS } from "./streetlamps";
import type { PropDefinition } from "./types";
import { VILLAGE_EXTRA_PROPS } from "./village-extra";

export { createPropSystems } from "./systems";

export const PROPS: PropDefinition[] = [
  ...HARBOUR_PROPS,
  ...VILLAGE_EXTRA_PROPS,
  ...COAST_PROPS,
  ...COUNTRYSIDE_PROPS,
  ...COUNTRY_EXTRA_PROPS,
  ...FARMSTEAD_PROPS,
  ...LANDMARK_PROPS,
  ...STREET_LAMP_PROPS,
];
