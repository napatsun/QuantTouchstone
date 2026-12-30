"""Trade Check: is a trading history better than luck? (spec 07, section 10)

`check_trades` and `check_equity` take the bytes of a CSV file and return the answers, with the
symbol, closing day and profit of each trade for the person who sent the file. They write no file
and log nothing. A file with a mistake raises `CsvInvalid`, which has row numbers,
column names and reason codes, but never a value from the file.
"""

from quanttouchstone.tradecheck.band import Band
from quanttouchstone.tradecheck.check import (
    AddedCost,
    Concentration,
    Costs,
    Days,
    Drawdown,
    Luck,
    TradeCheck,
    Trades,
    WorstPeriod,
    check_equity,
    check_trades,
)
from quanttouchstone.tradecheck.messages import Message
from quanttouchstone.tradecheck.reader import CsvInvalid, Problem

__all__ = [
    "AddedCost",
    "Band",
    "Concentration",
    "Costs",
    "CsvInvalid",
    "Days",
    "Drawdown",
    "Luck",
    "Message",
    "Problem",
    "TradeCheck",
    "Trades",
    "WorstPeriod",
    "check_equity",
    "check_trades",
]
