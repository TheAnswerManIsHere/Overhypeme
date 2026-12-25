# The faults section L1 was proven with

Kept on this branch only, not for `main`. Each fault is an exact text
replacement in the product's source, made one at a time and then put back.

- `spend.py`, `cl.py`, `cl2.py`: AI spending. `child.py`: child safety and old
  pictures. `draw.py`: the drawing show. `first.py`: the first few tried.
- `mx.py`, `mxd.py`: the runners. `lf.py`: the lightning's five faults and their
  runner. `pr.sh`: how one spec is run.

The runners hold the paths of the container they were written in; change those
before using them.
