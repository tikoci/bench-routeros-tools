/ip/dhcp-client/set [find interface=ether1] add-default-route=no
/interface/bridge/add name=internet comment="stands for the internet"
/ip/address/add address=203.0.113.10/32 interface=internet
:for i from=11 to=60 do={/ip/address/add address="203.0.113.$i/32" interface=internet}
/ip/address/add address=198.51.100.1/30 interface=ether2 comment=customer
/ip/firewall/mangle/add chain=postrouting action=change-ttl new-ttl=set:202 src-address=203.0.113.0/24 passthrough=yes comment="tells the ISPs apart"
/ip/firewall/filter/add chain=input action=passthrough protocol=tcp dst-port=80 dst-address=203.0.113.10 connection-state=new comment="counts web connections"
