# Overview

The Overview is the first page after sign-in. It changes to match the person signed in rather than
showing the same dashboard with controls removed.

## Engineer view

The Engineer's Home is short on purpose: a search box and your jobs.

- Type a name, code or barcode into **Find a part, code or barcode** and press Enter. The **Stock**
  page opens with that search already filled in (item code, name, barcode, or manufacturer part
  number), the stock by location behind each arrow, and links to [Item details](item-details.md).
- **Your jobs** has a card for each job you are on, with how many items are set aside for you and how
  many are on site. Select **Show stock for** a job to see the site stock and what is still waiting
  to be taken. A job you have finished and the office has not yet checked says so.
- **Your requests** says how many are waiting and how many were approved. Select **View** to see each
  request and its decision.

The Engineer view does not show business-wide low-stock totals, the full activity feed, or the
Office request queue.

## Office and Admin view

Office and Admin users see what is waiting on them. **Needs you** has one line for each thing that
needs doing, with the one button that deals with it. A line only appears when there is something to
do:

- **Jobs finished, ready to check**: **Check** opens Jobs showing the finished jobs.
- **Items running low**: **Order them** opens Reorder under Buying.
- **A closed job with stock still on site**: **Return it** opens that job.
- **Orders waiting for delivery**: **Confirm delivery** opens Buying, where the order's card has the same button.

When nothing needs doing, the page says nothing is waiting on you.

Below that, **requests to approve** lists the first five stock requests with **Approve** and
**Reject** on each, and **Jobs coming up** lists open jobs.

Under **Also worth a look**, select a heading to open **Stock waiting to be taken to site** (use its
toggle to focus on stock set aside for you) or **Recent activity**, which links to the full log.

## After a change

Pages reload their relevant data after a successful action. If a list is empty, use the link or
page action suggested in the empty state. For example, create an item from [Inventory](inventory.md)
or ask for stock from [Item details](item-details.md).

Related: [Inventory](inventory.md), [Jobs](jobs.md), [Stock requests](stock-requests.md),
[Transactions](transactions.md).
