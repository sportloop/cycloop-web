export type RideSample = {
  /** epoch ms */
  timestamp: number;
  distance: number;
  elevation: number;
  speed: number;
  power: number;
  cadence: number;
  heartRate: number;
};

export type RideTotals = {
  movingTime: number;
  distance: number;
  ascent: number;
  avgPower: number;
  normalizedPower: number;
  maxPower: number;
  avgSpeed: number;
  avgHeartRate: number;
  kilojoules: number;
};

/** Records the ride at 1 Hz and exports a TCX with distance and altitude. */
export class RideRecorder {
  readonly samples: RideSample[] = [];
  private lastAt = 0;
  private ascent = 0;
  private lastElevation: number | null = null;

  record(sample: RideSample) {
    if (sample.timestamp - this.lastAt < 1000) return;
    this.lastAt = sample.timestamp;
    if (this.lastElevation !== null && sample.elevation > this.lastElevation) {
      this.ascent += sample.elevation - this.lastElevation;
    }
    this.lastElevation = sample.elevation;
    this.samples.push(sample);
  }

  get isEmpty() {
    return this.samples.length < 2;
  }

  totals(): RideTotals {
    const s = this.samples;
    const moving = s.filter((p) => p.speed > 0.5);
    const sum = (arr: RideSample[], k: keyof RideSample) => arr.reduce((a, p) => a + p[k], 0);
    const avg = (arr: RideSample[], k: keyof RideSample) => (arr.length ? sum(arr, k) / arr.length : 0);

    // Normalized power: 30 s rolling average, 4th power mean, 4th root.
    let np = 0;
    if (s.length >= 30) {
      let window = 0;
      let acc = 0;
      let count = 0;
      for (let i = 0; i < s.length; i += 1) {
        window += s[i].power;
        if (i >= 30) window -= s[i - 30].power;
        if (i >= 29) {
          acc += (window / 30) ** 4;
          count += 1;
        }
      }
      np = (acc / count) ** 0.25;
    }
    const hr = s.filter((p) => p.heartRate > 0);
    return {
      movingTime: moving.length * 1000,
      distance: s.length ? s[s.length - 1].distance - s[0].distance : 0,
      ascent: this.ascent,
      avgPower: avg(moving, "power"),
      normalizedPower: np,
      maxPower: s.reduce((m, p) => Math.max(m, p.power), 0),
      avgSpeed: avg(moving, "speed"),
      avgHeartRate: avg(hr, "heartRate"),
      kilojoules: sum(s, "power") / 1000,
    };
  }

  toTcx(): string {
    const s = this.samples;
    if (!s.length) return "";
    const start = new Date(s[0].timestamp).toISOString();
    const origin = s[0].distance;
    const totals = this.totals();
    const points = s
      .map(
        (p) => `          <Trackpoint>
            <Time>${new Date(p.timestamp).toISOString()}</Time>
            <AltitudeMeters>${p.elevation.toFixed(1)}</AltitudeMeters>
            <DistanceMeters>${(p.distance - origin).toFixed(1)}</DistanceMeters>${
              p.heartRate > 0
                ? `
            <HeartRateBpm><Value>${Math.round(p.heartRate)}</Value></HeartRateBpm>`
                : ""
            }
            <Cadence>${Math.round(p.cadence)}</Cadence>
            <Extensions>
              <ns3:TPX>
                <ns3:Speed>${p.speed.toFixed(2)}</ns3:Speed>
                <ns3:Watts>${Math.round(p.power)}</ns3:Watts>
              </ns3:TPX>
            </Extensions>
          </Trackpoint>`
      )
      .join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
  <Activities>
    <Activity Sport="Biking">
      <Id>${start}</Id>
      <Lap StartTime="${start}">
        <TotalTimeSeconds>${((s[s.length - 1].timestamp - s[0].timestamp) / 1000).toFixed(0)}</TotalTimeSeconds>
        <DistanceMeters>${totals.distance.toFixed(1)}</DistanceMeters>
        <Intensity>Active</Intensity>
        <TriggerMethod>Manual</TriggerMethod>
        <Track>
${points}
        </Track>
      </Lap>
      <Creator xsi:type="Device_t" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Name>Cycloop</Name></Creator>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
`;
  }
}
