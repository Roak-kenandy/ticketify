-- A wrong stock entry can be removed. The slip stays in the movement history.
ALTER TYPE "StockMovementType" ADD VALUE 'REMOVE';
