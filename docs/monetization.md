# Cycloop monetization

Status: direction agreed, not built.

## Principles

- **Sponsors are part of the world.** Boards, banners, arches, team kits and sponsored events look like a real race. They add to the realism and are never pop-ups or interruptions.
- **No pay-to-win.** Nothing bought or earned changes speed, drafting, power or results. Racing stays honest: watts per kilo decide.
- **No dark patterns.** Every limit of the free tier is visible from the start. Free users can spend what they earn and finish what they start.
- **Sponsors are never removed.** Every rider sees them, paying or not. Paying riders get more choice, not an ad-free world.

## Tiers

### Free

- The full world, with realistic sponsor placements.
- **Jersey:** picks or is given one sponsored jersey. Light changes only (e.g. base colour).
- **Teams:** can join one of the sponsor teams (e.g. "Lumo Bikes Cycling") and wears the team's custom jersey. Team benefits are community only: cosmetics, team-only events, team chat and team leaderboards. Teams give no XP and no gameplay advantage.
- **Currency:** earned at a slow rate and spent in a small shop with a rotating set of cheap cosmetics.
- **Season pass:** the free track of each seasonal quest, with real rewards.
- **Events:** all public events, races and group rides.

### Paid

- **Jerseys:** the full jersey range, including jerseys with no sponsor logos. Riders choose what they wear, so the only ad a paying rider carries is one they picked.
- **Teams:** can create and join custom teams.
- **Customisation:** full range, including bike paint, decals and jerseys.
- **Currency:** earned faster, with access to the full shop.
- **Season pass:** the premium track, with the best seasonal collectibles.

### Both tiers

- **Segment sponsors:** KOM and sprint segments have a sponsor, e.g. "Ashcrown Climb, sponsored by Lumo Bikes".
- **Sponsor collaborations:** short-run quests, themes, routes, challenges and mini-games made with a sponsor, e.g. a pizza delivery mini-game sponsored by a pizza chain.
- **Hardware deals:** agreements with bike brands and component makers, as Zwift does.
- **Recurring events:** races and group rides, optionally sponsored by a partner, with a reward for finishing (e.g. 15% off at a clothing partner for completing their ride).

## Sponsorship rules

- **Density cap:** each area has a fixed number of sponsor spots, set now and not raised later. The world must never look like a stadium of boards.
- **One sponsor per category per area:** for example, never two bike brands on the same climb.
- **Brand categories:** prefer cycling and sport brands: bikes, components, nutrition, clothing, wearables and travel. No alcohol and no gambling. Be careful with brands that clash with fitness.
- **House brands fill every unsold spot:** the world's own fictional brands (Kumo Cola, Lumo Bikes, Velocity Oats, Natsu SPF50, Hoshi Hydration…). No board is ever empty or shows "your ad here".
- **Brand approval:** content is generated, so it costs almost nothing to make. Anything showing a real brand (logos, products, sponsor mini-games) still needs the sponsor's approval before it goes live.

## Sponsor reporting (needed before the first deal)

Sponsors renew only when they see results. Measure these per placement and per period:
- views (time on screen, share of screen) and unique riders;
- riders passing or attempting each sponsored segment;
- event entries and completions;
- discount code use and affiliate sales;
- jersey and team reach: riders wearing the kit, and other riders who saw it in group rides.

Report only aggregated figures; never sell individual rider data.

## Other revenue

- **Hardware bundles and affiliate links:** smart trainers and heart-rate straps (the game connects over Bluetooth in the browser), and subscription months bundled with trainer purchases.
- **Tourism-board routes:** regions pay for stylised versions of their famous climbs.
- **Corporate wellness:** company team challenges, sold per seat.
- **Coach marketplace:** coaches sell workout plans and training camps in the game, and Cycloop takes a share.
- **Charity rides:** sponsors match the money raised.
- **One-off cosmetic purchases:** for riders who won't subscribe.
- **Clubs:** real cycling clubs pay a club fee for a private team space and branded kit.

## Rough revenue estimate: in-world ads per MAU per month

These figures are unverified assumptions, not quotes from ad networks.

| | Low | Mid | High |
|---|---|---|---|
| Rides per month | 4 | 10 | 15 |
| Minutes per ride | 45 | 60 | 75 |
| Ad impressions counted per minute of riding | 0.5 | 1 | 1.5 |
| Impressions per MAU | 90 | 600 | 1,700 |
| Share of impressions an advertiser buys | 20% | 40% | 60% |
| Price per 1,000 impressions | $2 | $4 | $8 |
| Share kept after the ad network | 50% | 60% | 70% |
| **Revenue per MAU per month** | **~$0.02** | **~$0.58** | **~$5.70** |

- **Realistic range:** $0.10–$0.60 per MAU per month. At $0.30 per MAU, $1k/month needs about 3,300 MAU and $10k/month needs about 33,000 MAU.
- **Comparison with a subscription:** 3% of MAU paying $8/month is about $0.24 per MAU.
- **Direct sponsorship:** deals sold directly to cycling brands (per season, or per segment and event) should earn more per MAU than ad-network ads once there are a few thousand engaged riders.
- **Ad networks:** in-game ad networks mostly support Unity and Unreal. A custom three.js engine would need its own integration and independently verified view tracking. Start with direct deals and affiliate links.
- **Sequence:** small cycling brands, affiliate links and seasonal deals first. Large sponsors once there are about 10k+ engaged MAU.

## Risks

- **Consumer law:** the US FTC (Epic Games, 2022) and EU consumer authorities (2024 principles on in-game currencies) target exactly the patterns ruled out above. Show the real-money price of the currency, keep the free shop and free season track usable, and get a short legal review before launch.
- **Competition:** MyWhoosh is free to riders. Cycloop's edge is that it runs in the browser with no install, so the free tier must stay generous.
- **Overselling sponsor spots:** guarded by the density cap.
