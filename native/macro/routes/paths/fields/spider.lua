-- Sentra BSS Route: Spider (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:spider",
  kind = "field",
  target = "Spider",
  steps = {
    branch(method("cannon"), {
      ramp(),
      cannon(),
      keyDown("interact"),
      keyDown("back"),
      wait(100),
      keyUp("interact"),
      wait(1075),
      tap("jump"),
      tap("jump"),
      keyUp("back"),
      wait(300),
      tap("jump"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      wait(2000),
    }, {
      ramp(),
      walk(67.5, "back", "left"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      walk(31.5, "forward"),
      walk(13, "left", "forward"),
    }),
  },
})
