-- Sentra BSS Route: Mountain Top (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:mountaintop",
  kind = "field",
  target = "Mountain Top",
  steps = {
    branch(method("cannon"), {
      ramp(),
      cannon(),
      keyDown("interact"),
      wait(100),
      keyUp("interact"),
      wait(2800),
      walk(6, "forward"),
      walk(1, "right"),
    }, {
      ramp(),
      walk(67.5, "back", "left"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      walk(31, "forward"),
      walk(7.8, "left"),
      walk(10, "back"),
      walk(5, "right"),
      walk(1.5, "forward"),
      walk(60, "left"),
      walk(3.75, "right"),
      walk(85, "forward"),
      walk(45, "right"),
      walk(50, "back"),
      walk(60, "right"),
      walk(15.75, "forward", "left"),
      walk(13.5, "forward"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
    }),
  },
})
