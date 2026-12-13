-- Sentra BSS Route: Clover (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:clover",
  kind = "field",
  target = "Clover",
  steps = {
    branch(method("cannon"), {
      ramp(),
      cannon(),
      tap("camLeft"),
      keyDown("interact"),
      keyDown("forward"),
      wait(100),
      keyUp("interact"),
      wait(1100),
      tap("jump"),
      tap("jump"),
      keyUp("forward"),
      wait(3767),
      tap("jump"),
      tap("camRight"),
      wait(1500),
    }, {
      ramp(),
      walk(44.75, "back", "left"),
      walk(52.5, "left"),
      walk(2.8, "back", "right"),
      walk(7.7, "back"),
      walk(20.5, "left"),
      walk(5.5, "forward"),
    }),
  },
})
