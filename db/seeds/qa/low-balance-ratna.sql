-- QA helper script: temporarily set Ratna's account balance below PLN Pascabayar bill (M-16 insufficient balance scenario).
UPDATE ACCOUNTS SET BALANCE = 1200000.00 WHERE ACCOUNT_NUMBER = '0123456789';
-- Restore original seed balance:
-- UPDATE ACCOUNTS SET BALANCE = 18250000.00 WHERE ACCOUNT_NUMBER = '0123456789';
