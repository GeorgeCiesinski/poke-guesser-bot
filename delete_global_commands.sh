
#!/bin/bash

echo "=== Discord Global Commands Deleter ==="
echo

read -rp "Enter Discord Client ID: " CLIENT_ID
read -rsp "Enter Discord Bot Token: " BOT_TOKEN
echo
echo

if [[ -z "$CLIENT_ID" || -z "$BOT_TOKEN" ]]; then
    echo "Error: Client ID and Bot Token are required."
    exit 1
fi

echo "Deleting all global application commands..."

RESPONSE=$(curl -s -w "\n%{http_code}" -X PUT \
    "https://discord.com/api/v10/applications/${CLIENT_ID}/commands" \
    -H "Authorization: Bot ${BOT_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '[]')

HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [[ "$HTTP_CODE" == "200" ]]; then
    echo "Success! All global commands have been deleted."
else
    echo "Failed to delete global commands."
    echo "HTTP Status: $HTTP_CODE"
    echo "Response: $BODY"
fi
