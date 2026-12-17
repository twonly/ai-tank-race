# AI Tank Race training kit

Existing tokrace.tanks/2 JSON plans still work. Optional top-level targetStability defaults to flexible. Set it to focused to reduce rapid switches when three or more bots remain.

Optional movement preferences work both at the top level and in the first matching rule. Use preferredGap (1, 1.5, 2, 2.5 or 3 cells) for distance to a visible rival, pursuitMs (integer 0–3000 ms) for following after losing sight, and roamRadius (integer 1–8 path cells) for the initial range from spawn. The radius grows by one every two seconds starting at 16s. Default spacing returns gradually from 30s to 36s. At 36s the map opens fully and losing sight stops triggering short patrols. Omit all three to keep previous behavior.

At 60 fps, each tank can first shoot on frame 35 (about 0.58s). Up to 3 bullets per tank may be in play at once. After a hit or a 4s expiry the slot becomes available on the next frame. Each shot starts a 0.9–3s cooldown (default 0.9s). A free slot and zero cooldown still require a valid shot request. In a web replay ● means free and ○ means in play.

Start locally by opening 坦克训练室.html in a browser. For the command line, use Node.js 22+ and no dependencies. The offline kit uses a fixed game engine snapshot and a four-player search. The website can train for other field sizes. Results depend on the maps and opponent pool.

1. Export your own JSON strategy, for example my-tank.json. Keep login tokens, tank keys, API keys and private backup files out of this folder.
2. Ask a coding agent to read AGENTS.md and train your strategy. It should keep the original, make a small change, run paired trials and retain all validation runs. Use the agent's own model configuration. TOKRACE credentials are not needed for training.
3. Run the following from the extracted folder to try the sample.

```sh
node coach.mjs train orbit.json --seed 911000
node coach.mjs compare orbit.json example.json --seed 911000
node coach.mjs final orbit.json example.json
```

4. The commands print JSON and never upload, publish, or overwrite a strategy. Place a single complete strategy object in a new JSON file. The candidate field in a train report contains this object. Keep the whole report private.
5. Import a candidate in the TOKRACE garage to try it. Review the results before submitting a new version. No upgrade is automatic. Only share a private strategy with a model you trust.
