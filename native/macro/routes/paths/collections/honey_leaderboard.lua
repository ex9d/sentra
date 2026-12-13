-- Sentra BSS Route: Honey Leaderboard (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:honeylb",
  kind = "collect",
  target = "Honey Leaderboard",
  steps = {
    ramp(),
    walk(13, "left", "back"),
    walk(10, "back"),
    tap("camRight"),
    tap("camRight"),
    tap("camRight"),
    wait(2000),
  },
})
