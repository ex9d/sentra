-- Sentra BSS Route: Gingerbread House (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:gingerbread",
  kind = "collect",
  target = "Gingerbread House",
  steps = {
    ramp(),
    tap("camRight"),
    tap("camRight"),
    walk(4.7, "right"),
    keyDown("jump"),
    walk(1.5, "forward"),
    keyUp("jump"),
    wait(600),
    walk(6, "forward"),
    tap("camRight"),
    tap("camRight"),
    walk(25, "forward"),
    walk(3, "forward", "right"),
    walk(15, "forward"),
    walk(2, "forward", "right"),
    walk(12.5, "forward"),
  },
})
