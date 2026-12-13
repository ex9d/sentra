-- Sentra BSS Route: Honey Wreath (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:wreath",
  kind = "collect",
  target = "Honey Wreath",
  steps = {
    ramp(),
    keyDown("jump"),
    keyDown("right"),
    wait(100),
    keyUp("jump"),
    walk(2),
    keyDown("forward"),
    walk(1.8),
    keyUp("forward"),
    walk(19, "right"),
    walk(2.5, "back", "left"),
  },
})
