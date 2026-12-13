-- Sentra BSS Route: Gummy Beacon (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:gummybeacon",
  kind = "collect",
  target = "Gummy Beacon",
  steps = {
    ramp(),
    cannon(),
    keyDown("interact"),
    wait(100),
    keyUp("interact"),
    keyDown("left"),
    keyDown("forward"),
    wait(1070),
    tap("jump"),
    tap("jump"),
    wait(2200),
    keyUp("left"),
    wait(2200),
    tap("jump"),
    keyUp("forward"),
    wait(1200),
  },
})
