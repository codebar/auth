# Echoes the request target as the response body so the nginx smoke test can
# prove the original query reached the upstream unchanged.
require "socket"

port = Integer(ARGV.fetch(0))
server = TCPServer.new("127.0.0.1", port)

loop do
  client = server.accept
  request_line = client.gets.to_s
  while (line = client.gets) && line != "\r\n"
  end
  target = request_line.split(" ")[1].to_s
  client.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: #{target.bytesize}\r\nConnection: close\r\n\r\n#{target}")
  client.close
end
