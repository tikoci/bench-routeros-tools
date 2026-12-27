/ip/dhcp-client/set [find interface=ether1] add-default-route=no
/ip/address/add address=192.168.20.10/24 interface=ether2
/ip/route/add dst-address=0.0.0.0/0 gateway=192.168.20.1
