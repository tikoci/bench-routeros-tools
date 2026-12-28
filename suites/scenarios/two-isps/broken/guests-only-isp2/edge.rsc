/ip/route/remove [find routing-table=guest distance=2]
/routing/rule/set [find src-address=192.168.20.0/24] action=lookup-only-in-table
