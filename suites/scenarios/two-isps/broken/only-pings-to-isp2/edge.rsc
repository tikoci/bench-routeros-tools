/routing/rule/remove [find src-address=192.168.20.0/24]
/ip/firewall/mangle/add chain=prerouting action=mark-routing new-routing-mark=guest passthrough=no protocol=icmp src-address=192.168.20.0/24 dst-address=!192.168.0.0/16
