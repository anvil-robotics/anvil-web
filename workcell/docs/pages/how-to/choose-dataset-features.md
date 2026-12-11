# Choose what a dataset holds

Put a sensor of your own, a wrist force-torque sensor say, into the LeRobot dataset an export writes, beside the joints
or as a feature of its own; or change which channel is the action, and which cameras go in. This assumes the episodes
[log your data](log-your-own-data.md) on a channel recorded as JSON or protobuf, and runs in the sim as it is.

```python
--8<-- "choose_dataset_features.py"
```

1. **See what the episodes offer.** [`export_choices`][anvil.recorder.export_choices] reads the episodes' summaries: the
   cameras and the channels every one of them holds, each channel's numbers by the path that names them, and the
   features an export has when you give it none, the list to start from.
2. **Say what each feature is made of.** A [`VectorFeature`][anvil.recorder.VectorFeature] is a row of numbers a
   frame, its sources one after another: the [`Joints`][anvil.recorder.Joints] measured or commanded, and the
   [`Fields`][anvil.recorder.Fields] of a channel, each by its dotted path. A
   [`VideoFeature`][anvil.recorder.VideoFeature] is one camera under a name of yours; a camera no feature shows is not
   encoded. An [`InterventionFeature`][anvil.recorder.InterventionFeature] says whether teleop drove each frame,
   rather than a policy, as LeRobot's DAgger marks a person's corrections.
3. **Export with them.** [`DatasetExport`][anvil.recorder.DatasetExport] takes the list as `features`, in the order
   the dataset's columns are written, and refuses one the episodes cannot fill as it is made, before any video is
   encoded.

| to | give |
|---|---|
| add your sensor to `observation.state` | the default `observation.state` with a `Fields` of your topic after `Joints.MEASURED`, as above |
| keep your sensor a feature of its own | another `VectorFeature`, e.g. `key="observation.wrench"`, whose one source is the `Fields` |
| make the action something other than the joints commanded | an `action` whose source is a `Fields` of the channel that holds it, e.g. `/controller/ee_pose/command` with `paths=["arms.pose.position", "arms.pose.orientation"]` |
| leave a camera out, or rename it | the list without its `VideoFeature`, or with another `key` |
| leave out who drove each frame | the list without its `InterventionFeature` |

LeRobot's policies read `observation.state` and `action` by those names, and take `observation.images.<name>` as an
image; a feature under any other name is in the dataset, and reaches a policy only once the policy is configured to
read it.

Each frame takes the latest message on the channel at or before it. A frame whose latest message is older than the
source's [`max_age_ns`][anvil.recorder.Fields.max_age_ns] is left out rather than filled with a reading from before
the sensor went quiet, and [`LeRobotExport.num_frames_stale`][anvil.recorder.LeRobotExport.num_frames_stale] counts
them by topic.
