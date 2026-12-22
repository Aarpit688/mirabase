package mirabase

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"iter"
	"strings"
	"sync"
	"time"
)

// answerStreamIdle is how long a streamed answer may stay silent. The service sends a comment every 15 seconds
// while it works; three missed heartbeats mean a half-open connection.
const answerStreamIdle = 45 * time.Second

// sseMaxEvent is the largest single event the parser holds, in bytes: its data, and any other line of it not ended
// yet. A final answer with its citations is far smaller.
const sseMaxEvent = 16 * 1024 * 1024

var errSSEEventTooLarge = errors.New("server-sent event exceeds the size limit")

// AnswerEventType tells the events of a streamed answer apart.
type AnswerEventType string

const (
	// AnswerEventStart comes once, when retrieval is done and before any text.
	AnswerEventStart AnswerEventType = "start"
	// AnswerEventDelta carries the next piece of text, to append.
	AnswerEventDelta AnswerEventType = "delta"
	// AnswerEventReplace voids the text streamed so far; the final event has the answer.
	AnswerEventReplace AnswerEventType = "replace"
	// AnswerEventFinal carries the whole answer, the same object Answer returns. It is the last event.
	AnswerEventFinal AnswerEventType = "final"
)

// AnswerEvent is one event of a streamed answer. A failure is returned as an error, never as an event.
type AnswerEvent struct {
	Type AnswerEventType
	// Start is set on a start event.
	Start *AnswerStart
	// Text is the piece of a delta event.
	Text string
	// Answer is set on the final event.
	Answer *Answer
}

// AnswerStream is a streamed answer. Read it with Next and Event (like bufio.Scanner), or range over Events.
// Always Close it; closing before the final event cancels the answer on the service.
//
//	stream, err := mb.AnswerStream(ctx, "When do we ship?", nil)
//	if err != nil { return err }
//	defer stream.Close()
//	for stream.Next() {
//		if ev := stream.Event(); ev.Type == mirabase.AnswerEventDelta { fmt.Print(ev.Text) }
//	}
//	if err := stream.Err(); err != nil { return err }
//	answer := stream.Final()
type AnswerStream struct {
	res    *response
	meta   ResponseMeta
	parser sseParser
	buf    []byte
	queue  []AnswerEvent
	event  AnswerEvent
	text   strings.Builder
	final  *Answer
	err    error
	done   bool
	once   sync.Once
	ctx    context.Context

	// A read can return data and an error. Publish the error only after delivering every preceding event.
	pendingErr error
}

// AnswerStream sends the question and returns the open stream once the service has started answering. Retrieval
// errors and refusals (402, 429 after retries, 4xx) are returned here. Opening is retried with one Idempotency-Key;
// a stream that has started is not retried, and a streamed answer is charged when it completes.
func (c *Client) AnswerStream(ctx context.Context, question string, params *AnswerParams, opts ...RequestOption) (*AnswerStream, error) {
	body := c.answerBody(question, params)
	body.Stream = true
	data, err := json.Marshal(body)
	if err != nil {
		return nil, configError("invalid_request_body", "The request body could not be encoded: "+err.Error(), "fix_request")
	}
	res, err := c.t.do(ctx, &request{op: opAnswer, body: data}, opts, true)
	if err != nil {
		return nil, err
	}
	s := &AnswerStream{res: res, meta: res.meta, ctx: ctx}
	contentType := strings.ToLower(res.header.Get("Content-Type"))
	if !strings.Contains(contentType, "text/event-stream") && strings.Contains(contentType, "json") {
		// The service answered in one piece (a layer in between did not pass stream on): that is the final event.
		whole, err := io.ReadAll(io.LimitReader(res.stream, sseMaxEvent+1))
		res.release()
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			return nil, s.ended(err)
		}
		if err := s.queueFinal(whole); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// Meta is the response meta of the stream's headers.
func (s *AnswerStream) Meta() ResponseMeta { return s.meta }

// Text is the answer text so far. A replace event empties it and the final event sets it to the answer.
func (s *AnswerStream) Text() string { return s.text.String() }

// Final is the answer once the final event was read; nil before that.
func (s *AnswerStream) Final() *Answer { return s.final }

// Event is the event Next just read.
func (s *AnswerStream) Event() AnswerEvent { return s.event }

// Err is the error that stopped the stream; nil after the final event or Close.
func (s *AnswerStream) Err() error { return s.err }

// Close stops reading and closes the connection. Safe to call more than once.
func (s *AnswerStream) Close() error {
	s.once.Do(func() {
		s.done = true
		if s.res != nil && s.res.release != nil {
			s.res.release()
		}
	})
	return nil
}

// Next reads the next event; false at the end of the stream or on an error (see Err).
func (s *AnswerStream) Next() bool {
	for !s.done && len(s.queue) == 0 && s.pendingErr == nil && s.ctx.Err() == nil {
		if !s.read() {
			break
		}
	}
	if s.done {
		return false
	}
	if err := s.ctx.Err(); err != nil || len(s.queue) == 0 {
		s.err = err
		if err == nil {
			s.err = s.pendingErr
		}
		s.Close()
		return false
	}
	s.event, s.queue = s.queue[0], s.queue[1:]
	switch s.event.Type {
	case AnswerEventDelta:
		s.text.WriteString(s.event.Text)
	case AnswerEventReplace:
		s.text.Reset()
	case AnswerEventFinal:
		s.final = s.event.Answer
		s.text.Reset()
		s.text.WriteString(s.final.Answer)
		s.Close()
	}
	return true
}

// Events ranges over the events; the error, if any, comes last. Breaking out of the loop closes the stream.
func (s *AnswerStream) Events() iter.Seq2[AnswerEvent, error] {
	return func(yield func(AnswerEvent, error) bool) {
		defer s.Close()
		for s.Next() {
			if !yield(s.Event(), nil) {
				return
			}
		}
		if s.err != nil {
			yield(AnswerEvent{}, s.err)
		}
	}
}

// FinalAnswer reads the rest of the stream and returns the answer.
func (s *AnswerStream) FinalAnswer() (*Answer, error) {
	for s.Next() {
	}
	if s.err != nil {
		return nil, s.err
	}
	if s.final == nil {
		return nil, configError("stream_closed", "The answer stream was closed before its final event.", "use_answer_stream")
	}
	return s.final, nil
}

// read pulls one chunk from the connection and turns the events it completes into the queue. False when the
// stream stopped (error, end, or close).
func (s *AnswerStream) read() bool {
	if s.buf == nil {
		s.buf = make([]byte, 32*1024)
	}
	n, err := s.res.stream.Read(s.buf)
	if n > 0 {
		s.res.resetIdle()
		events, perr := s.parser.feed(s.buf[:n])
		if perr != nil {
			s.fail(s.tooLarge(perr))
			return false
		}
		for _, ev := range events {
			if !s.handle(ev) {
				return false
			}
			if ev.name == "final" {
				return true
			}
		}
	}
	if err != nil {
		if s.done {
			return false
		}
		if s.ctx.Err() != nil {
			s.fail(s.ctx.Err())
			return false
		}
		if errors.Is(err, io.EOF) {
			for _, ev := range s.parser.flush() {
				if !s.handle(ev) {
					return false
				}
				if ev.name == "final" {
					return true
				}
			}
			s.fail(s.ended(nil))
		} else {
			s.fail(s.ended(err))
		}
		return false
	}
	return true
}

func (s *AnswerStream) handle(ev sseEvent) bool {
	data := ev.data
	if data == "" {
		data = "{}"
	}
	switch ev.name {
	case "start":
		start := &AnswerStart{}
		if err := json.Unmarshal([]byte(data), start); err != nil {
			s.fail(s.ended(err))
			return false
		}
		s.queue = append(s.queue, AnswerEvent{Type: AnswerEventStart, Start: start})
	case "delta":
		var delta struct {
			Text string `json:"text"`
		}
		if err := json.Unmarshal([]byte(data), &delta); err != nil {
			s.fail(s.ended(err))
			return false
		}
		s.queue = append(s.queue, AnswerEvent{Type: AnswerEventDelta, Text: delta.Text})
	case "replace":
		s.queue = append(s.queue, AnswerEvent{Type: AnswerEventReplace})
	case "final":
		if err := s.queueFinal([]byte(data)); err != nil {
			s.fail(err)
			return false
		}
	case "error":
		var envelope struct {
			Error struct {
				Status int `json:"status"`
			} `json:"error"`
		}
		_ = json.Unmarshal([]byte(data), &envelope)
		status := envelope.Error.Status
		if status == 0 {
			// An error event that names no status counts as a failure of the service.
			status = 500
		}
		s.fail(errorFromBody(status, []byte(data), opAnswer, s.res.header))
		return false
	}
	// Event names this version does not know are ignored: the service may add more.
	return true
}

func (s *AnswerStream) queueFinal(data []byte) error {
	answer := &Answer{}
	if err := json.Unmarshal(data, answer); err != nil {
		return s.ended(err)
	}
	answer.Meta = s.meta
	s.queue = append(s.queue, AnswerEvent{Type: AnswerEventFinal, Answer: answer})
	return nil
}

func (s *AnswerStream) fail(err error) {
	s.pendingErr = err
	s.res.release()
}

func (s *AnswerStream) ended(cause error) *Error {
	t := true
	return &Error{Code: CodeStreamEnded, Message: "The answer stream ended before its final event.", Action: "wait_and_retry", Retryable: &t, Operation: opAnswer.id, RequestID: s.meta.RequestID, cause: cause}
}

// tooLarge is the error for an event over sseMaxEvent. Like a dropped connection it matches ErrConnection, but the
// service sent far more than any answer needs, so it is not retryable.
func (s *AnswerStream) tooLarge(cause error) *Error {
	f := false
	return &Error{Code: CodeStreamEventTooLarge, Message: cause.Error(), Retryable: &f, Operation: opAnswer.id, RequestID: s.meta.RequestID, cause: cause}
}

type sseEvent struct {
	name string
	data string
}

// sseParser reads server-sent events from bytes that arrive in any pieces. Comment lines and the id and retry
// fields are dropped. Lines end in \n, \r\n or a lone \r.
type sseParser struct {
	held    []byte
	name    string
	hasName bool
	data    []string
	size    int
}

func (p *sseParser) feed(chunk []byte) ([]sseEvent, error) {
	var events []sseEvent
	buf := append(p.held, chunk...)
	start := 0
	for {
		rel := bytes.IndexAny(buf[start:], "\r\n")
		if rel < 0 {
			break
		}
		end := start + rel
		// A lone \r at the end may be the first half of \r\n: wait for the next piece.
		if buf[end] == '\r' && end == len(buf)-1 {
			break
		}
		line := string(buf[start:end])
		if buf[end] == '\r' && end+1 < len(buf) && buf[end+1] == '\n' {
			start = end + 2
		} else {
			start = end + 1
		}
		if err := p.processLine(line, &events); err != nil {
			p.drop()
			return events, err
		}
	}
	p.held = append(p.held[:0:0], buf[start:]...)
	// A line or an event that never ends is not an answer: stop before it takes the process's memory.
	if p.size+p.heldLineSize() > sseMaxEvent {
		p.drop()
		return events, errSSEEventTooLarge
	}
	return events, nil
}

// drop lets go of what the parser held once an event passed the limit, so a failed stream that is kept around does
// not keep 16 MiB.
func (p *sseParser) drop() {
	p.held, p.name, p.hasName, p.data, p.size = nil, "", false, nil, 0
}

// heldLineSize is what the line that has not been processed adds: for a data line the data it will add (not "data: "
// or a held \r), for a line a held \r ended or what may still become a data line nothing more, and for any other line
// the bytes held.
func (p *sseParser) heldLineSize() int {
	held := p.held
	// A held \r ends the line whether or not \n follows.
	cr := len(held) > 0 && held[len(held)-1] == '\r'
	separator := 0
	if len(p.data) > 0 {
		separator = 1
	}
	if bytes.HasPrefix(held, []byte("data:")) {
		value := len(held) - len("data:")
		if cr {
			value--
		}
		if len(held) > 5 && held[5] == ' ' {
			value--
		}
		return max(value, 0) + separator
	}
	if cr {
		// An ended line of another field adds nothing; the field "data" with no colon adds an empty line.
		if string(held) == "data\r" {
			return separator
		}
		return 0
	}
	if strings.HasPrefix("data:", string(held)) {
		return 0
	}
	return len(held)
}

func (p *sseParser) processLine(line string, events *[]sseEvent) error {
	if line == "" {
		if p.hasName || len(p.data) > 0 {
			name := p.name
			if !p.hasName {
				name = "message"
			}
			*events = append(*events, sseEvent{name: name, data: strings.Join(p.data, "\n")})
		}
		p.name, p.hasName, p.data, p.size = "", false, nil, 0
		return nil
	}
	if line[0] == ':' {
		return nil
	}
	field, value := line, ""
	if i := strings.IndexByte(line, ':'); i >= 0 {
		field, value = line[:i], strings.TrimPrefix(line[i+1:], " ")
	}
	switch field {
	case "event":
		p.name, p.hasName = value, true
	case "data":
		// Count the size of the joined data, so the \n between lines too: empty lines are not free. Checked here, so
		// an event that ends in the same chunk is held to the limit as well.
		if len(p.data) > 0 {
			p.size++
		}
		p.size += len(value)
		if p.size > sseMaxEvent {
			return errSSEEventTooLarge
		}
		p.data = append(p.data, value)
	}
	return nil
}

// flush finalizes a trailing lone \r that feed held back waiting for a possible \n.
func (p *sseParser) flush() []sseEvent {
	if len(p.held) == 0 || p.held[len(p.held)-1] != '\r' {
		return nil
	}
	line := string(p.held[:len(p.held)-1])
	p.held = p.held[:0]
	var events []sseEvent
	// feed counted this line already (see heldLineSize), so it cannot pass the limit here.
	_ = p.processLine(line, &events)
	return events
}
